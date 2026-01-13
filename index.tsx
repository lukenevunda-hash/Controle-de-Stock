/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
*/
import {
  GoogleGenAI,
  Type,
  FunctionDeclaration,
} from '@google/genai';

// --- Types ---
interface Product {
  id: string;
  name: string;
  cost: number;
  price: number;
  quantity: number;
  minStock: number;
}

interface Transaction {
  id: string;
  date: string;
  type: 'BUY' | 'SELL';
  productName: string;
  quantity: number;
  total: number;
}

interface InventoryCollection {
  id: string;
  name: string;
  products: Product[];
  transactions: Transaction[];
}

// --- Data Management (Multi-Inventory) ---
class InventoryManager {
  collections: InventoryCollection[] = [];
  activeId: string = 'default';

  constructor() {
    this.load();
  }

  load() {
    const data = localStorage.getItem('inv_collections_v2');
    if (data) {
      this.collections = JSON.parse(data);
    } else {
      // Legacy data migration or default
      this.collections = [{
        id: 'default',
        name: 'Inventário Geral',
        products: JSON.parse(localStorage.getItem('inv_products') || '[]'),
        transactions: JSON.parse(localStorage.getItem('inv_transactions') || '[]')
      }];
    }
    this.activeId = localStorage.getItem('inv_active_id') || 'default';
  }

  save() {
    localStorage.setItem('inv_collections_v2', JSON.stringify(this.collections));
    localStorage.setItem('inv_active_id', this.activeId);
  }

  getActive() {
    return this.collections.find(c => c.id === this.activeId) || this.collections[0];
  }

  createCollection(name: string) {
    const id = Math.random().toString(36).substr(2, 9);
    this.collections.push({ id, name, products: [], transactions: [] });
    this.activeId = id;
    this.save();
    return id;
  }

  renameCollection(id: string, newName: string) {
    const col = this.collections.find(c => c.id === id);
    if (col) {
      col.name = newName;
      this.save();
    }
  }

  deleteCollection(id: string) {
    if (this.collections.length <= 1) return;
    this.collections = this.collections.filter(c => c.id !== id);
    if (this.activeId === id) this.activeId = this.collections[0].id;
    this.save();
  }

  // --- Inventory Operations on Active ---
  addProduct(product: Omit<Product, 'id'>) {
    const active = this.getActive();
    const newProduct = { ...product, id: Math.random().toString(36).substr(2, 9) };
    active.products.push(newProduct);
    this.save();
    return newProduct;
  }

  registerSale(productName: string, qty: number) {
    const active = this.getActive();
    const product = active.products.find(p => p.name.toLowerCase().includes(productName.toLowerCase()));
    
    if (!product) return { success: false, error: 'Produto não encontrado' };
    if (product.quantity < qty) return { success: false, error: 'Estoque insuficiente' };

    product.quantity -= qty;
    const trans: Transaction = {
      id: Date.now().toString(),
      date: new Date().toISOString(),
      type: 'SELL',
      productName: product.name,
      quantity: qty,
      total: product.price * qty
    };
    active.transactions.push(trans);
    this.save();
    return { success: true, product, trans };
  }

  registerPurchase(productName: string, qty: number, unitCost?: number) {
    const active = this.getActive();
    let product = active.products.find(p => p.name.toLowerCase().includes(productName.toLowerCase()));
    
    if (!product) {
      product = this.addProduct({
        name: productName,
        cost: unitCost || 0,
        price: (unitCost || 0) * 1.5,
        quantity: qty,
        minStock: 5
      });
    } else {
      product.quantity += qty;
      if (unitCost) product.cost = unitCost;
    }

    const trans: Transaction = {
      id: Date.now().toString(),
      date: new Date().toISOString(),
      type: 'BUY',
      productName: product.name,
      quantity: qty,
      total: (unitCost || product.cost) * qty
    };
    active.transactions.push(trans);
    this.save();
    return { success: true, product, trans };
  }

  getStats() {
    const active = this.getActive();
    const stockValue = active.products.reduce((acc, p) => acc + (p.quantity * p.cost), 0);
    const thisMonth = new Date().getMonth();
    const salesMonth = active.transactions
      .filter(t => t.type === 'SELL' && new Date(t.date).getMonth() === thisMonth)
      .reduce((acc, t) => acc + t.total, 0);
    
    return {
      stockValue,
      salesMonth,
      totalItems: active.products.length,
      lowStock: active.products.filter(p => p.quantity <= p.minStock).length
    };
  }
}

// --- AI Support Service ---
class AISupportService {
  private ai: GoogleGenAI;

  constructor() {
    this.ai = new GoogleGenAI({ apiKey: process.env.API_KEY });
  }

  async processInput(text: string, manager: InventoryManager) {
    const activeInventory = manager.getActive();

    const registerPurchaseFn: FunctionDeclaration = {
      name: 'register_purchase',
      parameters: {
        type: Type.OBJECT,
        description: 'Registra a compra (entrada) de produtos no estoque.',
        properties: {
          productName: { type: Type.STRING, description: 'Nome do produto' },
          quantity: { type: Type.NUMBER, description: 'Quantidade comprada' },
          unitCost: { type: Type.NUMBER, description: 'Preço unitário pago na compra' },
        },
        required: ['productName', 'quantity'],
      }
    };

    const registerSaleFn: FunctionDeclaration = {
      name: 'register_sale',
      parameters: {
        type: Type.OBJECT,
        description: 'Registra a venda (saída) de produtos do estoque.',
        properties: {
          productName: { type: Type.STRING, description: 'Nome do produto vendido' },
          quantity: { type: Type.NUMBER, description: 'Quantidade vendida' },
        },
        required: ['productName', 'quantity'],
      }
    };

    try {
      const response = await this.ai.models.generateContent({
        model: 'gemini-3-flash-preview',
        contents: text,
        config: {
          systemInstruction: `
            Você é o assistente oficial do SmartInventory AI (Angola Edition).
            A moeda usada é o Kwanza (Kz).
            Você deve ajudar o usuário com dúvidas sobre o app e executar operações de estoque.
            
            Informações Atuais:
            - Inventário Ativo: ${activeInventory.name}
            - Total de Produtos: ${activeInventory.products.length}
            
            Se o usuário pedir para vender ou comprar, use as funções.
            Se o usuário perguntar como usar o app, explique as seções: Dashboard, Inventário e Transações.
            Seja amigável e use termos comuns em Angola quando apropriado.
          `,
          tools: [{ functionDeclarations: [registerPurchaseFn, registerSaleFn] }],
        }
      });

      let resultText = response.text || "";
      
      if (response.functionCalls) {
        for (const call of response.functionCalls) {
          if (call.name === 'register_purchase') {
            const res = manager.registerPurchase(call.args.productName as string, call.args.quantity as number, call.args.unitCost as number);
            resultText += `\n✅ Sucesso: Registrada compra de ${call.args.quantity}x ${call.args.productName}.`;
          } else if (call.name === 'register_sale') {
            const res = manager.registerSale(call.args.productName as string, call.args.quantity as number);
            resultText += res.success ? `\n💰 Sucesso: Registrada venda de ${call.args.quantity}x ${call.args.productName}.` : `\n❌ Erro: ${res.error}`;
          }
        }
      }
      return resultText || "Entendi. Como posso ajudar mais?";
    } catch (e) {
      console.error(e);
      return "Tive um problema técnico, mas estou tentando resolver. Pode repetir?";
    }
  }
}

// --- UI Management ---
class UIManager {
  manager: InventoryManager;
  ai: AISupportService;
  currentTab: string = 'dashboard';

  constructor(manager: InventoryManager, ai: AISupportService) {
    this.manager = manager;
    this.ai = ai;
    this.init();
  }

  init() {
    this.render();
    this.setupEventListeners();
  }

  setupEventListeners() {
    const productForm = document.getElementById('product-form') as HTMLFormElement;
    productForm.onsubmit = (e) => {
      e.preventDefault();
      const p = {
        name: (document.getElementById('p-name') as HTMLInputElement).value,
        cost: parseFloat((document.getElementById('p-cost') as HTMLInputElement).value),
        price: parseFloat((document.getElementById('p-price') as HTMLInputElement).value),
        quantity: parseInt((document.getElementById('p-qty') as HTMLInputElement).value),
        minStock: parseInt((document.getElementById('p-min') as HTMLInputElement).value),
      };
      this.manager.addProduct(p);
      this.closeProductModal();
      this.render();
      productForm.reset();
    };

    const chatSend = document.getElementById('chat-send');
    const chatInput = document.getElementById('chat-input') as HTMLInputElement;
    const handleChat = async () => {
      const text = chatInput.value.trim();
      if (!text) return;
      this.addChatMessage('user', text);
      chatInput.value = '';
      
      const response = await this.ai.processInput(text, this.manager);
      this.addChatMessage('bot', response);
      this.render();
    };

    chatSend?.addEventListener('click', handleChat);
    chatInput?.addEventListener('keypress', (e) => e.key === 'Enter' && handleChat());
  }

  // --- Collection Actions ---
  createNewInventory() {
    const name = prompt("Nome do novo inventário:");
    if (name) {
      this.manager.createCollection(name);
      this.render();
    }
  }

  renameInventory() {
    const active = this.manager.getActive();
    const newName = prompt("Novo nome para o inventário:", active.name);
    if (newName && newName !== active.name) {
      this.manager.renameCollection(active.id, newName);
      this.render();
    }
  }

  selectInventory(id: string) {
    this.manager.activeId = id;
    this.manager.save();
    this.render();
  }

  switchTab(tab: string) {
    this.currentTab = tab;
    document.querySelectorAll('.nav-btn').forEach(btn => btn.classList.remove('active'));
    document.querySelector(`[onclick="window.ui.switchTab('${tab}')"]`)?.classList.add('active');
    
    ['dashboard-view', 'inventory-view', 'transactions-view'].forEach(v => {
      document.getElementById(v)?.classList.add('hidden');
    });
    document.getElementById(`${tab}-view`)?.classList.remove('hidden');
    this.render();
  }

  toggleChat() {
    document.getElementById('ai-chat-panel')?.classList.toggle('active');
  }

  addChatMessage(sender: 'user' | 'bot', text: string) {
    const history = document.getElementById('chat-history');
    if (!history) return;
    const div = document.createElement('div');
    if (sender === 'user') {
      div.className = 'ml-auto bg-slate-200 text-slate-800 p-3 rounded-2xl rounded-tr-none max-w-[85%] animate-fade-in shadow-sm';
    } else {
      div.className = 'mr-auto bg-indigo-600 text-white p-3 rounded-2xl rounded-tl-none max-w-[85%] animate-fade-in shadow-sm whitespace-pre-line';
    }
    div.innerText = text;
    history.appendChild(div);
    history.scrollTop = history.scrollHeight;
  }

  openProductModal() { document.getElementById('product-modal')?.classList.replace('hidden', 'flex'); }
  closeProductModal() { document.getElementById('product-modal')?.classList.replace('flex', 'hidden'); }

  render() {
    const active = this.manager.getActive();
    const stats = this.manager.getStats();

    // Headers
    document.getElementById('inventory-display-name')!.innerText = active.name;

    // Sidebar Collections
    const listEl = document.getElementById('inventory-list')!;
    listEl.innerHTML = this.manager.collections.map(c => `
      <button onclick="window.ui.selectInventory('${c.id}')" 
              class="w-full text-left px-3 py-2 rounded-lg text-sm transition-colors flex items-center gap-2 ${c.id === this.manager.activeId ? 'bg-indigo-600 text-white' : 'text-slate-400 hover:bg-slate-800'}">
        <i class="fas ${c.id === 'default' ? 'fa-warehouse' : 'fa-folder'}"></i>
        <span class="truncate">${c.name}</span>
      </button>
    `).join('');

    // Stats (Kwanza format)
    const kwanza = (val: number) => val.toLocaleString('pt-AO', { minimumFractionDigits: 2 }) + ' Kz';
    document.getElementById('stat-stock-value')!.innerText = kwanza(stats.stockValue);
    document.getElementById('stat-sales-month')!.innerText = kwanza(stats.salesMonth);
    document.getElementById('stat-total-items')!.innerText = stats.totalItems.toString();
    document.getElementById('stat-low-stock')!.innerText = stats.lowStock.toString();

    // Critical Table
    const criticalTable = document.getElementById('critical-products-table')!;
    criticalTable.innerHTML = active.products
      .filter(p => p.quantity <= p.minStock)
      .sort((a,b) => a.quantity - b.quantity)
      .map(p => `
        <tr class="hover:bg-slate-50 transition-colors">
          <td class="px-6 py-4 font-medium">${p.name}</td>
          <td class="px-6 py-4 text-red-500 font-bold">${p.quantity}</td>
          <td class="px-6 py-4">${kwanza(p.price)}</td>
          <td class="px-6 py-4"><span class="px-2 py-1 bg-red-100 text-red-700 text-[10px] uppercase font-bold rounded-full">Alerta</span></td>
        </tr>
      `).join('');

    // Inventory Table
    const invTable = document.getElementById('inventory-table')!;
    invTable.innerHTML = active.products.map(p => `
      <tr class="hover:bg-slate-50 transition-colors">
        <td class="px-6 py-4 font-medium text-slate-700">${p.name}</td>
        <td class="px-6 py-4 text-center font-bold ${p.quantity <= p.minStock ? 'text-amber-500' : ''}">${p.quantity}</td>
        <td class="px-6 py-4 text-slate-500 text-sm">${kwanza(p.cost)}</td>
        <td class="px-6 py-4 text-slate-700 font-medium">${kwanza(p.price)}</td>
        <td class="px-6 py-4 text-right">
           <button class="text-slate-400 hover:text-indigo-600 mx-1"><i class="fas fa-edit"></i></button>
           <button class="text-slate-400 hover:text-red-600 mx-1"><i class="fas fa-trash"></i></button>
        </td>
      </tr>
    `).join('');

    // Transactions Table
    const transTable = document.getElementById('transactions-table')!;
    transTable.innerHTML = [...active.transactions].reverse().map(t => `
      <tr class="hover:bg-slate-50">
        <td class="px-6 py-4 text-slate-400 text-[11px]">${new Date(t.date).toLocaleDateString('pt-AO')}</td>
        <td class="px-6 py-4">
          <span class="px-2 py-0.5 rounded text-[10px] font-bold ${t.type === 'SELL' ? 'bg-green-100 text-green-700' : 'bg-blue-100 text-blue-700'}">
            ${t.type === 'SELL' ? 'VENDA' : 'COMPRA'}
          </span>
        </td>
        <td class="px-6 py-4 text-slate-600">${t.productName}</td>
        <td class="px-6 py-4 text-slate-500">${t.quantity}</td>
        <td class="px-6 py-4 font-bold ${t.type === 'SELL' ? 'text-green-600' : 'text-slate-900'}">
          ${t.type === 'SELL' ? '+' : '-'} ${kwanza(t.total)}
        </td>
      </tr>
    `).join('');
  }
}

// Init
const manager = new InventoryManager();
const ai = new AISupportService();
const ui = new UIManager(manager, ai);

(window as any).ui = ui;
