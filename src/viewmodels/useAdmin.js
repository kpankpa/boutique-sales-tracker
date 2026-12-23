'use client';

import { useCallback, useEffect, useState } from 'react';
import { apiGet, apiPost } from './api';

export const adminTabs = [
  'Overview',
  'Products',
  'Stock',
  'Customers',
  'Sales',
  'Online orders',
  'Staff',
  'Branches',
  'Outbox',
  'Insights',
  'Shop settings'
];

export function useAdmin() {
  const [tab, setTab] = useState('Overview');
  const [summary, setSummary] = useState({ branches: [], totalSales: 0, totalAmount: 0 });
  const [lowStock, setLowStock] = useState([]);
  const [stock, setStock] = useState([]);
  const [stockByStyle, setStockByStyle] = useState([]);
  const [stockMovements, setStockMovements] = useState([]);
  const [stockCounts, setStockCounts] = useState([]);
  const [stockCountLines, setStockCountLines] = useState([]);
  const [products, setProducts] = useState([]);
  const [categories, setCategories] = useState([]);
  const [customers, setCustomers] = useState([]);
  const [sales, setSales] = useState([]);
  const [onlineOrders, setOnlineOrders] = useState([]);
  const [users, setUsers] = useState([]);
  const [branches, setBranches] = useState([]);
  const [outbox, setOutbox] = useState([]);
  const [audit, setAudit] = useState([]);
  const [analytics, setAnalytics] = useState({
    windowDays: 14,
    totals: [],
    topProducts: [],
    daily: [],
    topPurchased: [],
    salesDaily: [],
    salesByChannel: [],
    salesTotals: { orders: 0, revenue: 0, onlineRevenue: 0, posRevenue: 0, onlineOrders: 0, posOrders: 0 }
  });
  const [shopSettings, setShopSettings] = useState({
    companyName: '',
    whatsappNumber: '',
    deliveryOptions: [],
    paymentsConfigured: false,
    paymentsMode: null,
    onlinePaymentsEnabled: false,
    fulfilmentBranchId: null
  });
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const requested = new URLSearchParams(window.location.search).get('tab');
    if (requested && adminTabs.includes(requested)) setTab(requested);
  }, []);

  const load = useCallback(async (nextTab) => {
    setLoading(true);
    setError('');
    setMessage('');
    try {
      switch (nextTab) {
        case 'Overview': {
          const [report, lowStockRows, recent] = await Promise.all([
            apiGet('/reports/daily'),
            apiGet('/stock/low'),
            apiGet('/sales?limit=8')
          ]);
          setSummary(report);
          setLowStock(lowStockRows);
          setSales(recent);
          break;
        }
        case 'Products': {
          const [productList, categoryList, branchList] = await Promise.all([
            apiGet('/products'),
            apiGet('/categories'),
            apiGet('/branches')
          ]);
          setProducts(productList);
          setCategories(categoryList);
          setBranches(branchList);
          break;
        }
        case 'Stock': {
          const [stockRows, branchList, productList, styleRows] = await Promise.all([
            apiGet('/stock'),
            apiGet('/branches'),
            apiGet('/products'),
            apiGet('/stock/by-style')
          ]);
          setStock(stockRows);
          setStockByStyle(styleRows);
          setBranches(branchList);
          setProducts(productList);
          break;
        }
        case 'Customers':
          setCustomers(await apiGet('/customers'));
          break;
        case 'Sales':
          setSales(await apiGet('/sales?limit=100'));
          break;
        case 'Online orders': {
          const [orders, branchList] = await Promise.all([apiGet('/shop/orders'), apiGet('/branches')]);
          setOnlineOrders(orders);
          setBranches(branchList);
          break;
        }
        case 'Staff': {
          const [staff, branchList] = await Promise.all([apiGet('/users'), apiGet('/branches')]);
          setUsers(staff);
          setBranches(branchList);
          break;
        }
        case 'Branches':
          setBranches(await apiGet('/branches'));
          break;
        case 'Outbox': {
          const [events, log] = await Promise.all([apiGet('/outbox'), apiGet('/audit')]);
          setOutbox(events);
          setAudit(log);
          break;
        }
        case 'Insights':
          setAnalytics(await apiGet('/shop/analytics?days=14'));
          break;
        case 'Shop settings': {
          const [settings, branchList] = await Promise.all([apiGet('/settings'), apiGet('/branches')]);
          setShopSettings(settings);
          setBranches(branchList);
          break;
        }
        default:
          break;
      }
    } catch (failure) {
      setError(failure.message);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load(tab);
  }, [tab, load]);

  const submit = async (path, payload, successMessage = 'Saved.') => {
    setError('');
    setMessage('');
    try {
      const data = await apiPost(path, payload);
      await load(tab);
      setMessage(typeof successMessage === 'function' ? successMessage(data) : successMessage);
      return data ?? true;
    } catch (failure) {
      setError(failure.message);
      return false;
    }
  };

  const exportCustomers = async () => {
    setError('');
    try {
      return await apiGet('/customers/export');
    } catch (failure) {
      setError(failure.message);
      return null;
    }
  };

  const resetCredentials = async (userId) => {
    setError('');
    setMessage('');
    try {
      const data = await apiPost('/auth/reset', { id: userId });
      setMessage(`${data.name} (${data.username}). Temporary ${data.type}: ${data.temporary}. Share this with them privately.`);
      await load(tab);
      return data;
    } catch (failure) {
      setError(failure.message);
      return null;
    }
  };

  const importProducts = async (products) => {
    setError(''); setMessage('');
    const results = [];
    try {
      for (let start = 0; start < products.length; start += 10) {
        const response = await apiPost('/products/import', { products: products.slice(start, start + 10) });
        results.push(...(response.results || []));
      }
      await load(tab);
      const summary = { results, imported: results.filter((row) => row.ok).length, failed: results.filter((row) => !row.ok).length };
      setMessage(`Import finished: ${summary.imported} style${summary.imported === 1 ? '' : 's'} imported, ${summary.failed} needing attention.`);
      return summary;
    } catch (failure) {
      setError(failure.message);
      return null;
    }
  };

  return {
    tab,
    setTab,
    summary,
    lowStock,
    stock,
    stockByStyle,
    stockMovements,
    stockCounts,
    stockCountLines,
    products,
    categories,
    customers,
    sales,
    onlineOrders,
    users,
    branches,
    outbox,
    audit,
    analytics,
    shopSettings,
    loading,
    error,
    message,
    createProduct: (payload) => submit('/products', payload, (result) => {
      const count = Number(result?.count) || 0;
      const skipped = Number(result?.skipped) || 0;
      return `Saved ${count} new variant${count === 1 ? '' : 's'}${skipped ? `; left ${skipped} existing variant${skipped === 1 ? '' : 's'} and stock unchanged.` : '.'}`;
    }),
    importProducts,
    updateProduct: (payload) => submit('/products/update', payload, 'Product updated.'),
    createCategory: (payload) => submit('/categories', payload, 'Category saved.'),
    updateCategory: (payload) => submit('/categories/update', payload, 'Category updated.'),
    createCustomer: (payload) => submit('/customers', payload, 'Customer saved.'),
    updateCustomer: (payload) => submit('/customers/update', payload, 'Customer updated.'),
    createUser: (payload) => submit('/users', payload, 'Staff saved.'),
    updateUser: (payload) => submit('/users/update', payload, 'Staff updated.'),
    createBranch: (payload) => submit('/branches', payload, 'Branch saved.'),
    updateBranch: (payload) => submit('/branches/update', payload, 'Branch updated.'),
    adjustStock: (payload) => submit('/stock', payload, 'Stock adjusted.'),
    batchAdjustStock: (payload) => submit('/stock/batch', payload, (result) => {
      const count = Number(result?.results?.length) || 0;
      return `Adjusted ${count} item${count === 1 ? '' : 's'}.`;
    }),
    loadStockMovements: async (params = {}) => {
      setError('');
      try {
        const query = new URLSearchParams();
        if (params.branchId) query.set('branchId', params.branchId);
        if (params.productId) query.set('productId', params.productId);
        if (params.reason) query.set('reason', params.reason);
        if (params.limit) query.set('limit', params.limit);
        const suffix = query.toString() ? `?${query.toString()}` : '';
        const rows = await apiGet(`/stock/movements${suffix}`);
        setStockMovements(Array.isArray(rows) ? rows : []);
        return rows;
      } catch (failure) {
        setError(failure.message);
        return [];
      }
    },
    loadStockCounts: async (branchId = null) => {
      setError('');
      try {
        const url = branchId ? `/stock/counts?branchId=${encodeURIComponent(branchId)}` : '/stock/counts';
        const rows = await apiGet(url);
        setStockCounts(Array.isArray(rows) ? rows : []);
        return rows;
      } catch (failure) {
        setError(failure.message);
        return [];
      }
    },
    createStockCount: async (payload) => {
      const data = await submit('/stock/counts', payload, 'Stock count started.');
      if (data) await loadStockCounts();
      return data;
    },
    recordStockCountLine: async (payload) => {
      const data = await submit('/stock/counts/line', payload, 'Count line saved.');
      return data;
    },
    reconcileStockCount: async (payload) => {
      const data = await submit('/stock/counts/reconcile', payload, 'Stock count reconciled.');
      if (data) await loadStockCounts();
      return data;
    },
    getStockCountLines: async (countId) => {
      setError('');
      try {
        const rows = await apiGet(`/stock/counts/lines?countId=${encodeURIComponent(countId)}`);
        setStockCountLines(Array.isArray(rows) ? rows : []);
        return rows;
      } catch (failure) {
        setError(failure.message);
        return [];
      }
    },
    deactivateCustomer: (payload) => submit('/customers/deactivate', payload, 'Customer deactivated.'),
    fulfillOnlineOrder: (reference) => submit('/shop/orders/fulfil', { reference }, 'Online order fulfilled.'),
    updateShopSettings: (payload) => submit('/settings/update', payload, 'Shop settings saved.'),
    sendTestEmail: (payload = {}) => submit('/notifications/test-email', payload, 'Test email sent.'),
    exportCustomers,
    resetCredentials
  };
}
