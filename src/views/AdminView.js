'use client';

import { useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { useSession } from '../viewmodels/useSession';
import { useBarcodeScanner } from '../viewmodels/useBarcodeScanner';
import { adminTabs, useAdmin } from '../viewmodels/useAdmin';
import { apiGet } from '../viewmodels/api';
import { productCategories as defaultCategories, categoryLabel as fallbackCategoryLabel, displayProductName } from '../models/productOptions';
import { money, dateTime, formatDeliveryLabel } from './format';
import { Badge, Button, Card, DataTable, Field, Input, Modal, Select, Shell } from './components/ui';
import BrandLoader from './components/BrandLoader';
import { ScannerModal } from './components/ScannerModal';
import { ReceiptModal } from './components/ReceiptModal';
import { Barcode } from './components/Barcode';
import { ImagePicker } from './components/ImagePicker';
import { Icon } from './components/Icon';
import { productLabelBarcode } from '../models/barcode';
import { ProductImportPanel } from './components/ProductImportPanel';

const blankColorway = () => ({
  id: `colorway-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
  colorway: '',
  sizes: [],
  openingStockBySize: {},
  barcodesBySize: {},
  imageUrls: [],
  imagePositions: []
});
const blankProduct = {
  name: '',
  brand: '',
  colorway: '',
  category: 'shoes',
  sku: '',
  size: '',
  sizes: [],
  openingStockBySize: {},
  colorways: [blankColorway()],
  openingStockBranchId: '',
  barcode: '',
  imageUrl: '',
  imageUrls: [],
  imagePositions: [],
  price: '',
  cost: '',
  openingStock: '',
  active: true
};
const blankCategory = { name: '', sizeLabel: 'Size', sizes: '', active: true };
const blankCustomer = { name: '', phone: '', email: '', consent: true, creditLimit: '', tags: '', notes: '', active: true };
const blankUser = { name: '', username: '', role: 'cashier', branchId: '', pin: '', password: '', active: true };
const blankBranch = { name: '', code: '', active: true };
const blankStock = { branchId: '', sku: '', delta: '' };

function SalesLineChart({ salesDaily = [], windowDays = 14 }) {
  const end = new Date();
  end.setUTCHours(0, 0, 0, 0);
  const days = Math.max(1, Number(windowDays) || 14);
  const daily = new Map();
  for (const row of salesDaily) {
    const current = daily.get(row.day) || { pos: 0, online: 0 };
    current[row.channel === 'online' ? 'online' : 'pos'] += Number(row.revenue) || 0;
    daily.set(row.day, current);
  }
  const points = Array.from({ length: days }, (_, index) => {
    const date = new Date(end);
    date.setUTCDate(end.getUTCDate() - days + index + 1);
    const day = date.toISOString().slice(0, 10);
    const values = daily.get(day) || { pos: 0, online: 0 };
    return { day, ...values, total: values.pos + values.online };
  });
  const max = Math.max(0, ...points.map((point) => point.total));
  const scaleMax = max || 1;
  const x = (index) => 64 + (index * 536) / Math.max(1, points.length - 1);
  const y = (value) => 168 - (value / scaleMax) * 132;
  const line = (key) => points.map((point, index) => `${x(index)},${y(point[key])}`).join(' ');
  const lastPoint = points[points.length - 1];
  const axisMoney = (value) => `GHS ${new Intl.NumberFormat('en-GH', { notation: 'compact', maximumFractionDigits: 1 }).format(value)}`;

  return (
    <div className="insight-sales-chart">
      <div className="insight-chart-legend" aria-label="Chart series">
        <span><i className="total" />Total</span>
        <span><i className="pos" />In-store</span>
        <span><i className="online" />Online</span>
      </div>
      <svg className="insight-chart-svg" viewBox="0 0 620 210" role="img" aria-label={`Daily sales revenue for the last ${days} days`}>
        <line x1="64" y1="168" x2="600" y2="168" className="insight-chart-axis" />
        <line x1="64" y1="102" x2="600" y2="102" className="insight-chart-gridline" />
        <line x1="64" y1="36" x2="600" y2="36" className="insight-chart-gridline" />
        <text x="58" y="40" textAnchor="end" className="insight-chart-date">{axisMoney(max)}</text>
        <text x="58" y="106" textAnchor="end" className="insight-chart-date">{axisMoney(max / 2)}</text>
        <text x="58" y="172" textAnchor="end" className="insight-chart-date">{axisMoney(0)}</text>
        <polyline points={line('total')} className="insight-chart-line total" />
        <polyline points={line('pos')} className="insight-chart-line pos" />
        <polyline points={line('online')} className="insight-chart-line online" />
        {lastPoint && (
          <text x="600" y="194" textAnchor="end" className="insight-chart-date">
            {lastPoint.day.slice(5).replace('-', '/')}
          </text>
        )}
        {points.length > 1 && (
          <text x="64" y="194" textAnchor="start" className="insight-chart-date">
            {points[0].day.slice(5).replace('-', '/')}
          </text>
        )}
      </svg>
    </div>
  );
}

export default function AdminView() {
  const router = useRouter();
  const { user, loading, signOut, sessionExpiring } = useSession();
  const admin = useAdmin();
  const [product, setProduct] = useState(blankProduct);
  const [activeColorwayId, setActiveColorwayId] = useState(blankProduct.colorways[0].id);
  const [editingProductId, setEditingProductId] = useState(null);
  const [productScanStatus, setProductScanStatus] = useState('');
  const [productScanError, setProductScanError] = useState(false);
  const barcodeInputRef = useRef(null);
  const [customSizeByColorway, setCustomSizeByColorway] = useState({});
  const [category, setCategory] = useState(blankCategory);
  const [customer, setCustomer] = useState(blankCustomer);
  const [editingCustomerId, setEditingCustomerId] = useState(null);
  const [staff, setStaff] = useState(blankUser);
  const [editingUserId, setEditingUserId] = useState(null);
  const [branch, setBranch] = useState(blankBranch);
  const [stockAdjustment, setStockAdjustment] = useState(blankStock);
  const [stockItemSearch, setStockItemSearch] = useState('');
  const [shopForm, setShopForm] = useState({
    companyName: '',
    whatsappNumber: '',
    posterImageUrl: '',
    deliveryOptions: '',
    onlinePaymentsEnabled: true,
    fulfilmentBranchId: ''
  });
  const [stockBranchId, setStockBranchId] = useState('');
  const [stockFormError, setStockFormError] = useState('');
  const [stockView, setStockView] = useState('on-hand');
  const [batchBranchId, setBatchBranchId] = useState('');
  const [batchReason, setBatchReason] = useState('stock_in');
  const [batchReference, setBatchReference] = useState('');
  const [batchLines, setBatchLines] = useState([{ sku: '', delta: '' }]);
  const [batchError, setBatchError] = useState('');
  const [movementFilter, setMovementFilter] = useState({ branchId: '', reason: '' });
  const [countBranchId, setCountBranchId] = useState('');
  const [countNote, setCountNote] = useState('');
  const [activeCountId, setActiveCountId] = useState('');
  const [countLine, setCountLine] = useState({ productId: '', countedQty: '' });
  const [productSearchInput, setProductSearchInput] = useState('');
  const [productSearch, setProductSearch] = useState('');
  const [orderStatusFilter, setOrderStatusFilter] = useState('all');
  const [orderDetail, setOrderDetail] = useState(null);
  const [orderDetailLoading, setOrderDetailLoading] = useState(false);
  const [orderDetailError, setOrderDetailError] = useState('');
  const [scanTarget, setScanTarget] = useState(null);
  const [labelProduct, setLabelProduct] = useState(null);
  const [showLabelSheet, setShowLabelSheet] = useState(false);
  const [showReceiptScanner, setShowReceiptScanner] = useState(false);
  const [receiptData, setReceiptData] = useState(null);
  const [receiptOpen, setReceiptOpen] = useState(false);
  const [imageError, setImageError] = useState('');
  const [productFormError, setProductFormError] = useState('');
  const [insightDetail, setInsightDetail] = useState(null);
  const [insightDetailLoading, setInsightDetailLoading] = useState(false);
  const [insightDetailError, setInsightDetailError] = useState('');
  const insightRequestRef = useRef(0);

  useEffect(() => {
    insightRequestRef.current += 1;
    setProductSearchInput('');
    setProductSearch('');
    setOrderStatusFilter('all');
    setOrderDetail(null);
    setOrderDetailError('');
    setInsightDetail(null);
    setInsightDetailError('');
    setStockBranchId('');
    setStockFormError('');
  }, [admin.tab]);

  useEffect(() => {
    if (!loading && !user) router.replace('/staff');
    else if (!loading && user && user.role !== 'admin') router.replace('/staff/pos');
  }, [loading, user, router]);

  useEffect(() => {
    if (admin.shopSettings.companyName) {
      setShopForm({
        companyName: admin.shopSettings.companyName,
        whatsappNumber: admin.shopSettings.whatsappNumber || '',
        posterImageUrl: admin.shopSettings.posterImageUrl || '',
        deliveryOptions: (admin.shopSettings.deliveryOptions || []).map((option) => ({
          label: formatDeliveryLabel(option.label),
          fee: Number(option.fee) || 0,
          mode: option.mode === 'quote' ? 'quote' : 'flat'
        })),
        onlinePaymentsEnabled: admin.shopSettings.onlinePaymentsEnabled !== false,
        fulfilmentBranchId: admin.shopSettings.fulfilmentBranchId
          ? String(admin.shopSettings.fulfilmentBranchId)
          : ''
      });
    }
  }, [admin.shopSettings]);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const params = new URLSearchParams(window.location.search);
    const sku = params.get('sku');
    const branchId = params.get('branchId');
    const delta = params.get('delta');
    if (sku || branchId || delta) {
      setStockAdjustment({
        branchId: branchId || '',
        sku: sku || '',
        delta: delta || ''
      });
    }
  }, []);

  const fillProductForm = (item, mode, message) => {
    setEditingProductId(mode === 'edit' ? item.id : null);
    setActiveColorwayId(null);
    setProductFormError('');
    setProduct({
      ...blankProduct,
      sku: item.sku || '',
      name: item.name || '',
      brand: item.brand || '',
      colorway: item.colorway || '',
      category: item.category || 'other',
      size: item.size || '',
      barcode: item.barcode || '',
      price: item.price == null ? '' : String(item.price),
      cost: item.cost == null ? '' : String(item.cost),
      imageUrl: item.image_url ?? item.imageUrl ?? '',
      imageUrls: Array.isArray(item.image_urls) ? item.image_urls : (() => { try { return JSON.parse(item.image_urls || '[]'); } catch { return item.image_url ? [item.image_url] : []; } })(),
      imagePositions: Array.isArray(item.image_positions) ? item.image_positions : (() => { try { return JSON.parse(item.image_positions || '[]'); } catch { return []; } })(),
      sizes: [],
      colorways: [],
      openingStockBranchId: ''
    });
    setImageError('');
    setProductScanError(false);
    setProductScanStatus(message);
  };

  async function applyProductScan(rawCode) {
    const code = String(rawCode || '').trim().toUpperCase();
    if (!code) return;
    setProductScanStatus('');
    setProductScanError(false);

    try {
      const found = await apiGet(`/lookup?code=${encodeURIComponent(code)}`);
      if (found?.id) {
        fillProductForm(found, 'edit', `Found ${displayProductName(found.name, found.size, found.colorway, found.brand)} (${found.sku}). The form is now in edit mode.`);
        return;
      }
    } catch (failure) {
      if (failure.code !== 'CODE_NOT_FOUND') {
        setProductScanError(true);
        setProductScanStatus(failure.message || 'Could not look up that barcode.');
        return;
      }
    }

    setEditingProductId(null);
    setProduct((current) => ({ ...current, barcode: code }));
    setProductScanStatus('No saved item matches that barcode. It is entered below. Add the product details and save.');
  }

  const handleHardwareScan = (code, target) => {
    const isTextInput = target?.tagName === 'INPUT' || target?.tagName === 'TEXTAREA';
    if (isTextInput && target !== barcodeInputRef.current) return;
    applyProductScan(code);
  };

  useBarcodeScanner(handleHardwareScan, {
    enabled: admin.tab === 'Products' && !scanTarget && !labelProduct && !showLabelSheet && !showReceiptScanner && !receiptOpen
  });

  if (loading || !user || user.role !== 'admin') {
    return <BrandLoader fullScreen label="Loading your workspace" />;
  }

  const downloadReport = async (type) => {
    try {
      const result = await apiGet(`/reports/export?type=${encodeURIComponent(type)}`);
      const rows = Array.isArray(result?.rows) ? result.rows : [];
      if (!rows.length) {
        window.alert('No data available for this report yet.');
        return;
      }
      const headers = Array.from(rows.reduce((set, row) => {
        Object.keys(row || {}).forEach((k) => set.add(k));
        return set;
      }, new Set()));
      const escape = (value) => {
        if (value == null) return '';
        const text = typeof value === 'object' ? JSON.stringify(value) : String(value);
        return /[",\n]/.test(text) ? '"' + text.replace(/"/g, '""') + '"' : text;
      };
      const csv = [headers.join(','), ...rows.map((row) => headers.map((h) => escape(row[h])).join(','))].join('\n');
      const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `sneakwise-${type}-report.csv`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
    } catch (err) {
      window.alert(err?.message || 'Could not export report.');
    }
  };

  const create = async (action, payload, reset) => {
    const done = await action(payload);
    if (done) reset();
  };

  const categories = admin.categories.length > 0 ? admin.categories : defaultCategories;
  const selectedCategory = categories.find((item) => item.id === product.category)
    ?? categories[0]
    ?? defaultCategories[defaultCategories.length - 1];
  const resolveCategoryLabel = (id) => categories.find((item) => item.id === id)?.name
    ?? fallbackCategoryLabel(id);

  const productQuery = productSearch.trim().toLowerCase();
  const filteredProducts = admin.products.filter((row) => (
    !productQuery || [row.name, row.brand, row.colorway, row.sku, row.barcode, row.category, row.size, resolveCategoryLabel(row.category)]
      .some((value) => String(value ?? '').toLowerCase().includes(productQuery))
  ));
  const filteredStock = admin.stock.filter((row) => (
    !stockBranchId || String(row.branch_id) === stockBranchId
  ));
  const stockProductQuery = stockItemSearch.trim().toLowerCase();
  const stockProductOptions = admin.products.filter((item) => (
    !stockProductQuery || [item.sku, item.name, item.brand, item.colorway, item.size]
      .some((value) => String(value || '').toLowerCase().includes(stockProductQuery))
  ));
  // DataTable needs a stable id per row; stock is keyed by branch + product.
  const stockRows = filteredStock.map((row) => ({ ...row, id: `${row.branch_id}:${row.product_id}` }));
  const filteredCustomers = admin.customers;
  const filteredSales = admin.sales;
  const filteredUsers = admin.users;
  const filteredBranches = admin.branches;
  const filteredOutbox = admin.outbox;
  const filteredAudit = admin.audit;
  const filteredOnlineOrders = admin.onlineOrders.filter((row) => {
    const statusMatches = orderStatusFilter === 'all'
      || (orderStatusFilter === 'needs_action' ? row.needsAction : row.status === orderStatusFilter);
    return statusMatches;
  });
  const needsActionCount = admin.onlineOrders.filter((row) => row.needsAction).length;
  const analyticsByName = (name) => admin.analytics?.totals?.find((row) => row.eventName === name)?.events || 0;
  const openInsightDetails = async (eventName, title) => {
    const requestId = ++insightRequestRef.current;
    setInsightDetail({ type: 'event', eventName, title, total: analyticsByName(eventName), rows: [] });
    setInsightDetailLoading(true);
    setInsightDetailError('');
    try {
      const result = await apiGet(`/shop/analytics/details?days=${admin.analytics?.windowDays || 14}&event=${encodeURIComponent(eventName)}`);
      if (requestId === insightRequestRef.current) {
        setInsightDetail((current) => current ? { ...current, rows: result.rows || [] } : current);
      }
    } catch (failure) {
      if (requestId === insightRequestRef.current) setInsightDetailError(failure.message);
    } finally {
      if (requestId === insightRequestRef.current) setInsightDetailLoading(false);
    }
  };
  const openSalesDetails = async (title = 'Paid orders') => {
    const requestId = ++insightRequestRef.current;
    const total = Number(admin.analytics?.salesTotals?.orders) || 0;
    setInsightDetail({ type: 'sales', title, total, rows: [] });
    setInsightDetailLoading(true);
    setInsightDetailError('');
    try {
      const result = await apiGet(`/shop/analytics/sales?days=${admin.analytics?.windowDays || 14}`);
      if (requestId === insightRequestRef.current) {
        setInsightDetail((current) => current ? { ...current, total: result.totalOrders || total, rows: result.rows || [] } : current);
      }
    } catch (failure) {
      if (requestId === insightRequestRef.current) setInsightDetailError(failure.message);
    } finally {
      if (requestId === insightRequestRef.current) setInsightDetailLoading(false);
    }
  };

  const updateColorway = (id, patch) => {
    setProductFormError('');
    setProduct((current) => ({
      ...current,
      colorways: current.colorways.map((item) => item.id === id ? { ...item, ...patch } : item)
    }));
  };

  const openColorway = (id, scrollToPanel = false) => {
    setActiveColorwayId(id);
    if (!scrollToPanel) return;
    window.requestAnimationFrame(() => window.requestAnimationFrame(() => {
      const behavior = window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth';
      document.getElementById(`product-colorway-panel-${id}`)?.scrollIntoView({ behavior, block: 'nearest' });
    }));
  };

  const toggleColorwaySize = (id, size) => {
    setProductFormError('');
    setProduct((current) => ({
      ...current,
      colorways: current.colorways.map((item) => {
        if (item.id !== id) return item;
        const selected = item.sizes.includes(size);
        return {
          ...item,
          sizes: selected ? item.sizes.filter((value) => value !== size) : [...item.sizes, size],
          openingStockBySize: selected
            ? item.openingStockBySize
            : { ...item.openingStockBySize, [size]: item.openingStockBySize[size] ?? '0' },
          barcodesBySize: selected
            ? item.barcodesBySize
            : { ...item.barcodesBySize, [size]: item.barcodesBySize[size] ?? '' }
        };
      })
    }));
  };

  const addColorwaySize = (id) => {
    const size = String(customSizeByColorway[id] || '').trim();
    if (!size) return;
    setProduct((current) => ({
      ...current,
      colorways: current.colorways.map((item) => item.id !== id || item.sizes.includes(size) ? item : {
        ...item,
        sizes: [...item.sizes, size],
        openingStockBySize: { ...item.openingStockBySize, [size]: item.openingStockBySize[size] ?? '0' },
        barcodesBySize: { ...item.barcodesBySize, [size]: item.barcodesBySize[size] ?? '' }
      })
    }));
    setCustomSizeByColorway((current) => ({ ...current, [id]: '' }));
  };

  const downloadCustomers = async () => {
    const rows = await admin.exportCustomers();
    if (!rows) return;
    const blob = new Blob([JSON.stringify(rows, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `customers-${new Date().toISOString().slice(0, 10)}.json`;
    link.click();
    URL.revokeObjectURL(url);
  };

  const openReceipt = async (receiptNo) => {
    try {
      const sale = await apiGet(`/sales/receipt?no=${encodeURIComponent(receiptNo)}`);
      setReceiptData(sale);
      setReceiptOpen(true);
    } catch (failure) {
      window.alert(failure.message || 'Receipt not found.');
    }
  };

  const openOrderDetail = async (row) => {
    setOrderDetail({ ...row, lines: row.lines || [] });
    setOrderDetailLoading(true);
    setOrderDetailError('');
    try {
      const detail = await apiGet(`/shop/orders/detail?reference=${encodeURIComponent(row.reference)}`);
      setOrderDetail(detail);
    } catch (failure) {
      setOrderDetailError(failure.message || 'Could not load this order.');
    } finally {
      setOrderDetailLoading(false);
    }
  };

  const retryOrderFromDetail = async (reference) => {
    const done = await admin.fulfillOnlineOrder(reference);
    if (done) await openOrderDetail({ reference });
  };

  const labelBarcode = labelProduct ? productLabelBarcode(labelProduct) : null;

  const deactivateCustomer = async (row) => {
    const confirmed = window.confirm(
      `Deactivate ${row.name}? The record is kept, but it will no longer appear in the POS.`
    );
    if (confirmed) await admin.deactivateCustomer({ id: row.id });
  };

  const inlineActions = (row, helpers, extra = null) => helpers.editing ? (
    <div className="row">
      <Button onClick={helpers.saveEdit} disabled={helpers.saving}>{helpers.saving ? 'Saving…' : 'Save'}</Button>
      <Button variant="ghost" onClick={helpers.cancelEdit} disabled={helpers.saving}>Cancel</Button>
    </div>
  ) : (
    <div className="row">
      <Button variant="ghost" onClick={helpers.startEdit}>Edit</Button>
      {extra}
    </div>
  );

  const stockLabel = (row) => `${displayProductName(row.product_name, row.size, row.colorway, row.brand)} at ${row.branch_name}`;

  const stockActions = (row, helpers) => helpers.editing ? (
    <div className="stock-actions">
      <button
        type="button"
        className="icon-button icon-button-success"
        onClick={helpers.saveEdit}
        disabled={helpers.saving}
        aria-label={`Save stock for ${stockLabel(row)}`}
        title="Save new quantity"
      >
        <Icon name={helpers.saving ? 'refresh' : 'check'} size={17} className={helpers.saving ? 'spin' : ''} />
      </button>
      <button
        type="button"
        className="icon-button"
        onClick={helpers.cancelEdit}
        disabled={helpers.saving}
        aria-label="Cancel stock edit"
        title="Cancel"
      >
        <Icon name="close" size={17} />
      </button>
    </div>
  ) : (
    <div className="stock-actions">
      <button
        type="button"
        className="icon-button"
        onClick={helpers.startEdit}
        aria-label={`Edit stock on hand for ${stockLabel(row)}`}
        title="Edit stock on hand"
      >
        <Icon name="pencil" size={17} />
      </button>
    </div>
  );

  const saveStockQty = async (row, draft) => {
    const next = Number(draft.qty);
    if (!Number.isFinite(next) || next < 0) {
      setStockFormError('Enter a quantity of zero or more.');
      return false;
    }
    const current = Number(row.qty ?? 0);
    if (next === current) {
      setStockFormError('');
      return true;
    }
    const done = await admin.adjustStock({
      branchId: row.branch_id,
      sku: row.sku,
      delta: next - current
    });
    setStockFormError(done ? '' : 'Could not update stock. Please try again.');
    return done;
  };

  const summaryCards = [
    { label: "Today's sales", value: admin.summary.totalSales },
    { label: "Today's total", value: money(admin.summary.totalAmount) },
    { label: 'Branches', value: admin.summary.branches.length }
  ];

  return (
    <Shell
      user={user}
      onSignOut={signOut}
      sessionExpiring={sessionExpiring}
      links={[
        { href: '/staff/pos', label: 'POS' },
        { href: '/staff/admin', label: 'Admin' },
        { href: '/staff/sop', label: 'Order SOP' }
      ]}
    >
      <div className="page-head">
        <div className="row-between">
          <div>
            <p className="eyebrow">Management</p>
            <h1>Admin</h1>
          </div>
        </div>
        <nav className="tabs" aria-label="Admin sections">
          {adminTabs.map((tab) => (
            <button key={tab} type="button" className={tab === admin.tab ? 'active' : ''} onClick={() => admin.setTab(tab)} aria-current={tab === admin.tab ? 'page' : undefined}>
              {tab}
            </button>
          ))}
        </nav>
      </div>

      {admin.error && <div className="alert alert-error" role="alert">{admin.error}</div>}
      {admin.message && <div className="alert alert-success" role="status">{admin.message}</div>}
      {admin.loading && <BrandLoader compact label="Loading workspace data" />}

      {admin.tab === 'Overview' && (
        <div className="stack">
          <div className="metric-grid">
            {summaryCards.map((card) => (
              <div className="metric" key={card.label}>
                <span>{card.label}</span>
                <strong>{card.value}</strong>
              </div>
            ))}
          </div>
          <Card title="Today by branch">
            <DataTable
              columns={[
                { key: 'name', label: 'Branch', render: (row) => row.name },
                { key: 'count', label: 'Sales', render: (row) => row.saleCount },
                { key: 'cash', label: 'Cash', render: (row) => money(row.methods.cash) },
                { key: 'momo', label: 'MoMo', render: (row) => money(row.methods.momo) },
                { key: 'amount', label: 'Total', render: (row) => money(row.amount) }
              ]}
              rows={admin.summary.branches}
              empty="No sales today."
            />
          </Card>
          <Card title="Low stock">
            <DataTable
              columns={[
                { key: 'branch', label: 'Branch', render: (row) => row.branch_name },
                { key: 'sku', label: 'Code', render: (row) => row.sku },
                { key: 'name', label: 'Item', render: (row) => displayProductName(row.name, row.size, row.colorway, row.brand) },
                { key: 'qty', label: 'On hand', render: (row) => row.qty }
              ]}
              rows={admin.lowStock}
              empty="Nothing is below its reorder level."
            />
          </Card>
        </div>
      )}

      {admin.tab === 'Products' && (
        <div className="stack">
          <ProductImportPanel onImport={admin.importProducts} />
          <Card
            title={editingProductId ? 'Edit product variant' : 'Create sneaker style'}
            subtitle={editingProductId
              ? 'Model name and brand changes apply to all its colours and sizes. Colourway and gallery edits apply across that colour’s sizes.'
              : 'Enter the model once, then add each colourway with its own photos, available sizes, barcodes, and opening stock. Reuse its style code later to add missing colours or sizes; existing variants and quantities stay unchanged.'}
            actions={editingProductId ? (
              <Button variant="ghost" onClick={() => {
                setEditingProductId(null);
                setProduct(blankProduct);
                setActiveColorwayId(blankProduct.colorways[0].id);
                setProductFormError('');
                setProductScanStatus('');
                setProductScanError(false);
              }}>
                <Icon name="plus" size={16} /> New product
              </Button>
            ) : null}
          >
            <form className="form-grid" onSubmit={async (event) => {
              event.preventDefault();
              setProductFormError('');
              if (!editingProductId) {
                const incompleteColorway = product.colorways.find((item) => (
                  !item.colorway.trim() || (selectedCategory.sizes.length > 0 && item.sizes.length === 0)
                ));
                if (incompleteColorway) {
                  setActiveColorwayId(incompleteColorway.id);
                  setProductFormError(selectedCategory.sizes.length > 0 && !incompleteColorway.sizes.length
                    ? `Choose at least one ${selectedCategory.sizeLabel.toLowerCase()} for ${incompleteColorway.colorway || 'each colourway'}.`
                    : 'Enter a name for every colourway before saving.');
                  return;
                }
              }
              const payload = editingProductId ? {
                id: editingProductId,
                name: product.name,
                brand: product.brand,
                colorway: product.colorway,
                category: product.category,
                size: product.size,
                barcode: product.barcode,
                imageUrl: product.imageUrl,
                imageUrls: product.imageUrls,
                imagePositions: product.imagePositions,
                price: product.price,
                cost: product.cost,
                active: true
              } : {
                name: product.name,
                brand: product.brand,
                category: product.category,
                baseSku: product.sku,
                price: product.price,
                cost: product.cost,
                openingStockBranchId: product.openingStockBranchId,
                colorways: product.colorways.map(({ colorway, sizes, openingStockBySize, barcodesBySize, imageUrls, imagePositions }) => ({
                  colorway,
                  sizes,
                  openingStockBySize,
                  barcodesBySize,
                  imageUrls,
                  imagePositions
                }))
              };
              const saved = editingProductId
                ? await admin.updateProduct(payload)
                : await admin.createProduct(payload);
              if (saved) {
                setProduct(blankProduct);
                setActiveColorwayId(blankProduct.colorways[0].id);
                setProductFormError('');
                setEditingProductId(null);
                setImageError('');
                setProductScanStatus('');
                setProductScanError(false);
              }
            }}>
              {productScanStatus && (
                <div className={`scan-fill-status${productScanError ? ' is-error' : ''}`} role="status">
                  <Icon name={productScanError ? 'alert' : 'check'} size={16} />
                  <span>{productScanStatus}</span>
                </div>
              )}
              <Field label="Category">
                <Select value={product.category} disabled={Boolean(editingProductId)} onChange={(event) => setProduct((current) => ({
                  ...current,
                  category: event.target.value,
                  sizes: [],
                  size: '',
                  openingStockBySize: {},
                  colorways: current.colorways.map((item) => ({ ...item, sizes: [], openingStockBySize: {}, barcodesBySize: {} }))
                }))}>
                  {categories.map((item) => (
                    <option key={item.id} value={item.id}>{item.name}</option>
                  ))}
                </Select>
              </Field>
              <Field label="Product name" hint={editingProductId ? 'Updates every colour and size in this style.' : undefined}><Input value={product.name} onChange={(event) => setProduct({ ...product, name: event.target.value })} required /></Field>
              <Field label="Brand (optional)" hint={editingProductId ? 'Updates every colour and size in this style.' : 'Examples: Nike, adidas, New Balance.'}><Input value={product.brand} onChange={(event) => setProduct({ ...product, brand: event.target.value })} maxLength={80} placeholder="e.g. Nike" /></Field>
              {editingProductId && <Field label="Colorway" hint="Renaming this colourway updates all of its sizes."><Input value={product.colorway} onChange={(event) => setProduct({ ...product, colorway: event.target.value })} maxLength={100} /></Field>}
              <Field label={editingProductId ? 'Item code' : 'Style code'} hint={editingProductId ? 'Kept unchanged to protect sales history' : 'Each variant gets a unique code such as CODE-BLACK-42'}>
                <Input
                  value={product.sku}
                  disabled={Boolean(editingProductId)}
                  onChange={(event) => setProduct({ ...product, sku: event.target.value })}
                  required
                />
              </Field>
              {editingProductId && <Field
                label="Barcode (optional)"
                hint="Manufacturer barcode for this size and colour. Scan it or type it."
              >
                <div className="row">
                  <Input
                    ref={barcodeInputRef}
                    value={product.barcode}
                    onChange={(event) => setProduct((current) => ({ ...current, barcode: event.target.value }))}
                    placeholder="e.g. 6001234567890"
                  />
                  <Button
                    type="button"
                    variant="secondary"
                    disabled={!product.barcode.trim()}
                    onClick={() => applyProductScan(product.barcode)}
                    title="Look up this code and fill the form"
                  >
                    <Icon name="refresh" size={15} /> Fill
                  </Button>
                  <Button
                    type="button"
                    variant="secondary"
                    onClick={() => setScanTarget({
                      title: 'Scan barcode',
                      hint: 'Scan the manufacturer barcode on the box. Existing items open in edit mode; a new barcode fills the barcode field.',
                      apply: applyProductScan
                    })}
                  >
                    <Icon name="scan" size={15} /> Scan
                  </Button>
                </div>
              </Field>}
              {editingProductId && <Field label="Colourway gallery" hint="Recommended: 1200 × 1500 px (4:5 portrait) so the shoe fills the storefront card. Use the first photo as the main image, then add detail angles.">
                <ImagePicker
                  multiple
                  value={product.imageUrls}
                  onChange={(imageUrls) => setProduct((current) => ({ ...current, imageUrls, imageUrl: imageUrls[0] || '' }))}
                  positions={product.imagePositions}
                  onPositionsChange={(imagePositions) => setProduct((current) => ({ ...current, imagePositions }))}
                  onError={setImageError}
                />
              </Field>}
              {imageError && <div className="alert alert-error" role="alert">{imageError}</div>}
              {productFormError && <div className="alert alert-error" role="alert">{productFormError}</div>}
              <Field label="Price (GH₵)"><Input type="number" min="0" step="0.01" value={product.price} onChange={(event) => setProduct({ ...product, price: event.target.value })} required /></Field>
              <Field label="Cost (GH₵)"><Input type="number" min="0" step="0.01" value={product.cost} onChange={(event) => setProduct({ ...product, cost: event.target.value })} /></Field>
              {!editingProductId && (
                <Field label="Opening stock branch" hint="Starting quantities are recorded only at this branch. Leave blank when you will receive stock later.">
                  <Select value={product.openingStockBranchId} onChange={(event) => setProduct((current) => ({ ...current, openingStockBranchId: event.target.value }))}>
                    <option value="">No opening stock yet</option>
                    {admin.branches.filter((item) => Number(item.active) === 1).map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
                  </Select>
                </Field>
              )}
              {editingProductId ? (
                <Field label="Size (optional)" hint="Leave blank for items with no size">
                  <Input value={product.size} disabled onChange={(event) => setProduct({ ...product, size: event.target.value })} placeholder="e.g. Free size" />
                </Field>
              ) : (
                <div className="field product-colorways-field">
                  <div className="product-colorways-heading">
                    <div>
                      <span className="field-label">Colourways and variants</span>
                      <span className="field-hint">Add each colour once, then choose its available sizes. Customers see the style with these colour and size options together.</span>
                    </div>
                    <Button type="button" variant="secondary" disabled={product.colorways.length >= 12} onClick={() => {
                      const next = blankColorway();
                      setProductFormError('');
                      setProduct((current) => ({ ...current, colorways: [...current.colorways, next] }));
                      openColorway(next.id, true);
                    }}>Add colourway</Button>
                  </div>
                  <div className="product-colorways-list">
                    {product.colorways.map((item, index) => {
                      const itemSizes = selectedCategory.sizes.length ? item.sizes : [null];
                      const isOpen = activeColorwayId === item.id;
                      const stockSizes = itemSizes.map((size) => size || '__standard');
                      const openingUnits = stockSizes.reduce((total, size) => total + (Number(item.openingStockBySize[size]) || 0), 0);
                      return (
                        <section className="product-colorway-card" key={item.id}>
                          <button
                            className="product-colorway-toggle"
                            type="button"
                            aria-expanded={isOpen}
                            aria-controls={`product-colorway-panel-${item.id}`}
                            onClick={() => setActiveColorwayId(isOpen ? null : item.id)}
                          >
                            <span className="product-colorway-thumb">
                              {item.imageUrls[0]
                                ? <img src={item.imageUrls[0]} alt="" style={{ objectPosition: `${item.imagePositions[0]?.x ?? 50}% ${item.imagePositions[0]?.y ?? 50}%` }} />
                                : <Icon name="box" size={19} />}
                            </span>
                            <span className="product-colorway-summary">
                              <strong>{item.colorway.trim() || `Colourway ${index + 1}`}</strong>
                              <small>{item.sizes.length ? `${item.sizes.length} ${item.sizes.length === 1 ? 'size' : 'sizes'}` : selectedCategory.sizes.length ? 'No sizes selected' : 'Standard size'} · {item.imageUrls.length} {item.imageUrls.length === 1 ? 'photo' : 'photos'} · {openingUnits} opening units</small>
                            </span>
                            <span className="product-colorway-edit-label">{isOpen ? 'Close' : 'Edit'}</span>
                            <Icon name="chevronDown" size={18} className={isOpen ? 'is-expanded' : ''} />
                          </button>
                          {isOpen && <div className="product-colorway-panel" id={`product-colorway-panel-${item.id}`}>
                            <div className="product-colorway-panel-head">
                              <span>Colour and variant details</span>
                              {product.colorways.length > 1 && <Button type="button" variant="ghost" onClick={() => {
                                const next = product.colorways.filter((entry) => entry.id !== item.id);
                                setProductFormError('');
                                setProduct((current) => ({ ...current, colorways: current.colorways.filter((entry) => entry.id !== item.id) }));
                                if (activeColorwayId === item.id) setActiveColorwayId(next[0]?.id || null);
                              }}>Remove colourway</Button>}
                            </div>
                            <Field label="Colourway name" hint="Use a shopper-friendly name such as White/Black or Sail Brown.">
                              <Input value={item.colorway} maxLength={100} placeholder="e.g. White / Black" required onChange={(event) => updateColorway(item.id, { colorway: event.target.value })} />
                            </Field>
                            {selectedCategory.sizes.length > 0 && <div className="field">
                              <span className="field-label">Available {selectedCategory.sizeLabel.toLowerCase()}s</span>
                              <div className="size-picker">
                                {selectedCategory.sizes.map((size) => <button key={size} type="button" className={item.sizes.includes(size) ? 'size-chip active' : 'size-chip'} onClick={() => toggleColorwaySize(item.id, size)}>{size}</button>)}
                              </div>
                              <div className="row">
                                <Input value={customSizeByColorway[item.id] || ''} onChange={(event) => setCustomSizeByColorway((current) => ({ ...current, [item.id]: event.target.value }))} placeholder="Custom size" />
                                <Button type="button" variant="secondary" onClick={() => addColorwaySize(item.id)}>Add size</Button>
                              </div>
                              <span className="field-hint">Select sizes sold in this colourway.</span>
                            </div>}
                            <Field label="Colourway photos" hint="Recommended: 1200 × 1500 px (4:5 portrait). The same gallery is used for all sizes of this colour.">
                              <ImagePicker
                                multiple
                                value={item.imageUrls}
                                positions={item.imagePositions}
                                onChange={(imageUrls) => updateColorway(item.id, { imageUrls })}
                                onPositionsChange={(imagePositions) => updateColorway(item.id, { imagePositions })}
                                onError={setImageError}
                              />
                            </Field>
                            {itemSizes.length > 0 ? <div className="product-variant-grid" role="group" aria-label={`Size, barcode, and opening stock for colourway ${index + 1}`}>
                              <span>{selectedCategory.sizes.length ? selectedCategory.sizeLabel : 'Variant'}</span><span>Barcode (optional)</span><span>Opening qty</span>
                              {itemSizes.map((size) => {
                                const sizeKey = size || '__standard';
                                return <div className="product-variant-row" key={sizeKey}>
                                  <strong>{size || 'Standard'}</strong>
                                  <Input value={item.barcodesBySize[sizeKey] || ''} onChange={(event) => updateColorway(item.id, { barcodesBySize: { ...item.barcodesBySize, [sizeKey]: event.target.value } })} placeholder="Scan/type barcode" aria-label={`Barcode for ${item.colorway || 'colourway'} ${size || 'standard'}`} />
                                  <Input type="number" min="0" step="1" value={item.openingStockBySize[sizeKey] ?? '0'} onChange={(event) => updateColorway(item.id, { openingStockBySize: { ...item.openingStockBySize, [sizeKey]: event.target.value } })} aria-label={`Opening quantity for ${item.colorway || 'colourway'} ${size || 'standard'}`} />
                                </div>;
                              })}
                            </div> : <small className="field-hint">Choose at least one size to create this colourway.</small>}
                          </div>}
                        </section>
                      );
                    })}
                  </div>
                </div>
              )}

              <div className="row">
                <Button type="submit" disabled={admin.loading}>{admin.loading ? 'Saving…' : editingProductId ? 'Save changes' : 'Save style and variants'}</Button>
              </div>
            </form>
          </Card>
          <Card title="Add category" subtitle="Create product categories and their size options. Edit existing categories right in the table below.">
            <form className="form-grid" onSubmit={async (event) => {
              event.preventDefault();
              const payload = {
                name: category.name,
                sizeLabel: category.sizeLabel,
                sizes: category.sizes,
                active: category.active
              };
              create(admin.createCategory, payload, () => setCategory(blankCategory));
            }}>
              <Field label="Category name"><Input value={category.name} onChange={(event) => setCategory({ ...category, name: event.target.value })} required /></Field>
              <Field label="Size label" hint="Example: Shoe size, Waist size, Size"><Input value={category.sizeLabel} onChange={(event) => setCategory({ ...category, sizeLabel: event.target.value })} /></Field>
              <Field label="Sizes" hint="Comma-separated. Leave blank for no-size items."><Input value={category.sizes} onChange={(event) => setCategory({ ...category, sizes: event.target.value })} placeholder="e.g. 38, 39, 40 or S, M, L" /></Field>
              <div className="row">
                <Button type="submit">Save category</Button>
              </div>
            </form>
          </Card>
          <Card title="Categories" subtitle="Use Edit to change a category right in the table. Enter saves, Esc cancels.">
            <DataTable
              sortable
              onSaveEdit={(row, draft) => admin.updateCategory({
                id: row.id,
                name: draft.name,
                sizeLabel: draft.sizeLabel,
                sizes: draft.sizes,
                active: row.active
              })}
              columns={[
                { key: 'name', label: 'Name', editable: true, render: (row) => row.name },
                { key: 'sizeLabel', label: 'Size label', editable: true, editValue: (row) => row.sizeLabel || 'Size', render: (row) => row.sizeLabel || 'Size' },
                { key: 'sizes', label: 'Sizes', editable: true, editValue: (row) => Array.isArray(row.sizes) ? row.sizes.join(', ') : '', render: (row) => row.sizes?.length ? row.sizes.join(', ') : 'No size' },
                { key: 'status', label: 'Status', render: (row) => row.active ? <Badge tone="success">Active</Badge> : <Badge>Inactive</Badge> },
                { key: 'action', label: '', render: (row, helpers) => inlineActions(row, helpers, (
                  <Button variant="ghost" onClick={() => {
                    if (row.active && !window.confirm(`Deactivate category "${row.name}"?`)) return;
                    admin.updateCategory({
                      id: row.id,
                      name: row.name,
                      sizeLabel: row.sizeLabel || 'Size',
                      sizes: Array.isArray(row.sizes) ? row.sizes : [],
                      active: !row.active
                    });
                  }}>{row.active ? 'Deactivate' : 'Activate'}</Button>
                )) }
              ]}
              rows={categories}
              empty="No categories yet."
            />
          </Card>
          <Card
            title="Sellable variants"
            subtitle={`${filteredProducts.length} variant${filteredProducts.length === 1 ? '' : 's'} shown. Each row is one colour and size with its own code, barcode, price, and stock. Use Details to manage model and shared colourway information.`}
            actions={<Button variant="secondary" onClick={() => setShowLabelSheet(true)}>Print label sheet</Button>}
          >
            <form
              className="admin-product-search"
              role="search"
              onSubmit={(event) => {
                event.preventDefault();
                setProductSearch(productSearchInput.trim());
              }}
            >
              <Input
                type="search"
                value={productSearchInput}
                onChange={(event) => setProductSearchInput(event.target.value)}
                placeholder="Search by name, brand, colorway, code, or size"
                aria-label="Search products"
              />
              <Button type="submit" variant="secondary">Search</Button>
            </form>
            <DataTable
              searchable={false}
              sortable
              onSaveEdit={(row, draft) => admin.updateProduct({
                id: row.id,
                name: row.name,
                brand: row.brand,
                colorway: row.colorway,
                category: row.category,
                size: row.size,
                barcode: draft.barcode,
                price: draft.price,
                cost: draft.cost,
                active: row.active
              })}
              columns={[
                { key: 'sku', label: 'Code', render: (row) => row.sku },
                { key: 'image_url', label: 'Photo',
                  render: (row) => row.image_url
                    ? <img className="table-thumb" src={row.image_url} alt="" loading="lazy" />
                    : <span className="muted">-</span> },
                { key: 'name', label: 'Name', render: (row) => row.name },
                { key: 'brand', label: 'Brand', render: (row) => row.brand || '-' },
                { key: 'colorway', label: 'Colorway', render: (row) => row.colorway || '-' },
                { key: 'size', label: 'Size', render: (row) => row.size || '-' },
                { key: 'barcode', label: 'Barcode', editable: true,
                  editValue: (row) => row.barcode || '',
                  editRender: (value, onChange) => (
                    <div className="row">
                      <Input value={value ?? ''} onChange={(event) => onChange(event.target.value)} aria-label="Edit barcode" placeholder="Scan or type" />
                      <Button variant="secondary" onClick={() => setScanTarget({ title: 'Scan barcode', apply: (code) => onChange(code) })}>Scan</Button>
                    </div>
                  ),
                  render: (row) => row.barcode || '-' },
                { key: 'category', label: 'Category', render: (row) => resolveCategoryLabel(row.category) },
                { key: 'price', label: 'Price', editable: true, editType: 'number', editValue: (row) => String(row.price ?? ''), render: (row) => money(row.price) },
                { key: 'cost', label: 'Cost', editable: true, editType: 'number', editValue: (row) => String(row.cost ?? ''), render: (row) => row.cost != null ? money(row.cost) : '-' },
                { key: 'status', label: 'Status', render: (row) => row.active ? <Badge tone="success">Active</Badge> : <Badge>Inactive</Badge> },
                { key: 'action', label: '', render: (row, helpers) => inlineActions(row, helpers, (
                  <>
                    <Button variant="ghost" onClick={() => setLabelProduct(row)}>Label</Button>
                    <Button variant="ghost" onClick={() => fillProductForm(row, 'edit', `Editing ${displayProductName(row.name, row.size, row.colorway, row.brand)}.`)}>Details</Button>
                    <Button variant="ghost" onClick={() => {
                      if (row.active && !window.confirm(`Deactivate ${displayProductName(row.name, row.size, row.colorway, row.brand)}?`)) return;
                      admin.updateProduct({
                        id: row.id,
                        name: row.name,
                        category: row.category || 'other',
                        size: row.size,
                        price: row.price,
                        cost: row.cost,
                        active: !row.active
                      });
                    }}>{row.active ? 'Deactivate' : 'Activate'}</Button>
                  </>
                )) }
              ]}
              rows={filteredProducts}
              empty={productSearch ? 'No products match your search.' : 'No products yet.'}
            />
          </Card>
        </div>
      )}

      {admin.tab === 'Stock' && (
        <div className="stack">
          <Card
            title="Stock"
            subtitle="Adjust stock, review by style, track movements, and run stock counts."
            actions={(
              <div className="actions">
                {['on-hand', 'by-style', 'batch', 'movements', 'counts'].map((view) => (
                  <Button key={view} type="button" variant={stockView === view ? 'primary' : 'ghost'} onClick={() => setStockView(view)}>
                    {view === 'on-hand' ? 'On hand' : view === 'by-style' ? 'By style' : view === 'batch' ? 'Batch adjust' : view === 'movements' ? 'Movements' : 'Stock counts'}
                  </Button>
                ))}
              </div>
            )}
          >
            <p className="muted">Use the tabs to switch between day-to-day adjustments and audit tools.</p>
          </Card>

          {(stockView === 'on-hand' || stockView === 'batch') && (
            <Card title="Adjust stock" subtitle="Positive for a delivery or stock count; negative for a write-off.">
              <form className="form-grid" onSubmit={(event) => {
                event.preventDefault();
                create(admin.adjustStock, stockAdjustment, () => { setStockAdjustment(blankStock); setStockItemSearch(''); });
              }}>
                <Field label="Branch">
                  <Select value={stockAdjustment.branchId} onChange={(event) => setStockAdjustment({ ...stockAdjustment, branchId: event.target.value })} required>
                    <option value="">Select branch</option>
                    {admin.branches.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
                  </Select>
                </Field>
                <Field label="Find item" hint="Search by model, brand, colourway, size, or item code.">
                  <Input
                    type="search"
                    value={stockItemSearch}
                    onChange={(event) => setStockItemSearch(event.target.value)}
                    placeholder="e.g. Jordan black 42 or AJ1-BLK-42"
                    aria-label="Search stock items"
                  />
                </Field>
                <Field label="Item">
                  <Select value={stockAdjustment.sku} onChange={(event) => setStockAdjustment({ ...stockAdjustment, sku: event.target.value })} required>
                    <option value="">{stockProductOptions.length ? 'Select item' : 'No matching items'}</option>
                    {stockProductOptions.map((item) => <option key={item.id} value={item.sku}>{displayProductName(item.name, item.size, item.colorway, item.brand)} ({item.sku})</option>)}
                  </Select>
                </Field>
                <Field label="Change" hint="For example 12 or -3">
                  <Input type="number" step="any" value={stockAdjustment.delta} onChange={(event) => setStockAdjustment({ ...stockAdjustment, delta: event.target.value })} required />
                </Field>
                <Button type="submit">Adjust stock</Button>
              </form>
            </Card>
          )}

          {stockView === 'batch' && (
            <Card title="Batch adjustment" subtitle="Adjust multiple items in one go (useful for deliveries).">
              <form className="stack" onSubmit={async (event) => {
                event.preventDefault();
                setBatchError('');
                const lines = batchLines
                  .map((line) => ({ sku: String(line.sku || '').trim(), delta: Number(line.delta) }))
                  .filter((line) => line.sku && Number.isFinite(line.delta) && line.delta !== 0);
                if (!batchBranchId) { setBatchError('Choose a branch.'); return; }
                if (!lines.length) { setBatchError('Add at least one valid line.'); return; }
                const result = await admin.batchAdjustStock({ branchId: Number(batchBranchId), reason: batchReason, reference: batchReference || null, lines });
                if (result) {
                  setBatchLines([{ sku: '', delta: '' }]);
                  setBatchReference('');
                }
              }}>
                <div className="form-grid">
                  <Field label="Branch">
                    <Select value={batchBranchId} onChange={(event) => setBatchBranchId(event.target.value)} required>
                      <option value="">Select branch</option>
                      {admin.branches.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
                    </Select>
                  </Field>
                  <Field label="Reason">
                    <Select value={batchReason} onChange={(event) => setBatchReason(event.target.value)}>
                      <option value="stock_in">Stock in / delivery</option>
                      <option value="stock_out">Stock out</option>
                      <option value="write_off">Write-off</option>
                      <option value="correction">Correction</option>
                    </Select>
                  </Field>
                  <Field label="Reference (optional)">
                    <Input value={batchReference} onChange={(event) => setBatchReference(event.target.value)} placeholder="e.g. delivery note, invoice" />
                  </Field>
                </div>
                {batchError ? <div className="alert alert-error" role="alert"><Icon name="alert" size={16} /><span>{batchError}</span></div> : null}
                <div className="stack">
                  {batchLines.map((line, index) => (
                    <div className="form-grid" key={`batch-${index}`}>
                      <Field label={index === 0 ? 'Item code (SKU)' : ' '}>
                        <Input value={line.sku} onChange={(event) => {
                          const next = [...batchLines]; next[index] = { ...next[index], sku: event.target.value }; setBatchLines(next);
                        }} placeholder="SKU / item code" list="batch-sku-options" />
                      </Field>
                      <Field label={index === 0 ? 'Qty change' : ' '}>
                        <Input type="number" step="any" value={line.delta} onChange={(event) => {
                          const next = [...batchLines]; next[index] = { ...next[index], delta: event.target.value }; setBatchLines(next);
                        }} placeholder="e.g. 12 or -1" />
                      </Field>
                      <div style={{ display: 'flex', alignItems: 'end' }}>
                        <Button type="button" variant="ghost" onClick={() => setBatchLines(batchLines.filter((_, i) => i !== index))} disabled={batchLines.length === 1}>Remove</Button>
                      </div>
                    </div>
                  ))}
                </div>
                <datalist id="batch-sku-options">
                  {admin.products.map((item) => <option key={item.id} value={item.sku}>{displayProductName(item.name, item.size, item.colorway, item.brand)}</option>)}
                </datalist>
                <div className="actions">
                  <Button type="button" variant="ghost" onClick={() => setBatchLines([...batchLines, { sku: '', delta: '' }])}>Add line</Button>
                  <Button type="submit">Apply batch adjustment</Button>
                </div>
              </form>
            </Card>
          )}

          {stockView === 'by-style' && (
            <Card title="Stock by style" subtitle="Grouped by style/model so you can see colourways and sizes at a glance.">
              <DataTable
                sortable
                columns={[
                  { key: 'name', label: 'Style / model', render: (row) => (
                    <div>
                      <strong>{displayProductName(row.name, null, null, row.brand)}</strong>
                      <div className="muted">{row.style_code || 'No style code'}</div>
                    </div>
                  ) },
                  { key: 'category', label: 'Category', render: (row) => row.category || '—' },
                  { key: 'colorways', label: 'Colourways', render: (row) => (Array.isArray(row.colorways) ? row.colorways.join(', ') : row.colorways) || '—' },
                  { key: 'sizes', label: 'Sizes', render: (row) => (Array.isArray(row.sizes) ? row.sizes.join(', ') : row.sizes) || '—' },
                  { key: 'total_units', label: 'Total units', render: (row) => <strong>{row.total_units}</strong> },
                  { key: 'variants', label: 'Variants', render: (row) => `${row.variants_in_stock}/${row.variants} in stock` }
                ]}
                rows={(admin.stockByStyle || []).map((row, index) => ({ ...row, id: row.style_code || `${row.name}-${index}` }))}
                empty="No stock grouped by style yet."
              />
            </Card>
          )}

          {stockView === 'movements' && (
            <Card
              title="Stock movements"
              subtitle="Recent stock in/out, adjustments, and count reconciliations."
              actions={(
                <div className="actions">
                  <Select value={movementFilter.branchId} onChange={(event) => setMovementFilter({ ...movementFilter, branchId: event.target.value })} aria-label="Filter movements by branch">
                    <option value="">All branches</option>
                    {admin.branches.map((branch) => <option key={branch.id} value={branch.id}>{branch.name}</option>)}
                  </Select>
                  <Select value={movementFilter.reason} onChange={(event) => setMovementFilter({ ...movementFilter, reason: event.target.value })} aria-label="Filter movements by reason">
                    <option value="">All reasons</option>
                    <option value="stock_in">Stock in</option>
                    <option value="stock_out">Stock out</option>
                    <option value="write_off">Write-off</option>
                    <option value="correction">Correction</option>
                    <option value="stock_count">Stock count</option>
                    <option value="sale">Sale</option>
                  </Select>
                  <Button type="button" variant="ghost" onClick={() => admin.loadStockMovements({
                    ...(movementFilter.branchId ? { branchId: movementFilter.branchId } : {}),
                    ...(movementFilter.reason ? { reason: movementFilter.reason } : {})
                  })}>Refresh</Button>
                </div>
              )}
            >
              <DataTable
                sortable
                columns={[
                  { key: 'created_at', label: 'When', render: (row) => dateTime(row.created_at) },
                  { key: 'branch_name', label: 'Branch' },
                  { key: 'product_name', label: 'Item', render: (row) => displayProductName(row.product_name, row.size, row.colorway, row.brand) },
                  { key: 'sku', label: 'Code', render: (row) => <code className="code-chip">{row.sku}</code> },
                  { key: 'delta', label: 'Change', render: (row) => <strong style={{ color: Number(row.delta) < 0 ? '#b42318' : '#027a48' }}>{Number(row.delta) > 0 ? `+${row.delta}` : row.delta}</strong> },
                  { key: 'reason', label: 'Reason' },
                  { key: 'reference', label: 'Reference', render: (row) => row.reference || '—' },
                  { key: 'user_name', label: 'By', render: (row) => row.user_name || '—' }
                ]}
                rows={admin.stockMovements || []}
                empty="No movements loaded yet. Click Refresh to load."
              />
            </Card>
          )}

          {stockView === 'counts' && (
            <>
              <Card title="Stock count" subtitle="Create a count session, record counted quantities, then reconcile variances into stock.">
                <form className="form-grid" onSubmit={async (event) => {
                  event.preventDefault();
                  const result = await admin.createStockCount({ branchId: Number(countBranchId), note: countNote || null });
                  if (result?.id) {
                    setActiveCountId(String(result.id));
                    setCountNote('');
                    await admin.getStockCountLines(result.id);
                  }
                }}>
                  <Field label="Branch">
                    <Select value={countBranchId} onChange={(event) => setCountBranchId(event.target.value)} required>
                      <option value="">Select branch</option>
                      {admin.branches.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
                    </Select>
                  </Field>
                  <Field label="Note (optional)">
                    <Input value={countNote} onChange={(event) => setCountNote(event.target.value)} placeholder="e.g. End of day count" />
                  </Field>
                  <Button type="submit">Start count</Button>
                </form>
              </Card>

              <Card
                title="Count sessions"
                subtitle="Open a count to add lines, then reconcile when ready."
                actions={<Button type="button" variant="ghost" onClick={() => admin.loadStockCounts()}>Refresh</Button>}
              >
                <DataTable
                  sortable
                  columns={[
                    { key: 'id', label: 'ID' },
                    { key: 'branch_name', label: 'Branch' },
                    { key: 'status', label: 'Status', render: (row) => <Badge tone={row.status === 'reconciled' ? 'success' : 'warning'}>{row.status}</Badge> },
                    { key: 'counted_by_name', label: 'Counted by', render: (row) => row.counted_by_name || '—' },
                    { key: 'created_at', label: 'Created', render: (row) => dateTime(row.created_at) },
                    { key: 'note', label: 'Note', render: (row) => row.note || '—' },
                    { key: 'action', label: '', render: (row) => (
                      <div className="actions">
                        <Button type="button" variant="ghost" onClick={async () => { setActiveCountId(String(row.id)); await admin.getStockCountLines(row.id); }}>Open</Button>
                        {row.status !== 'reconciled' ? (
                          <Button type="button" variant="ghost" onClick={async () => { await admin.reconcileStockCount({ countId: row.id }); await admin.getStockCountLines(row.id); await admin.loadStockCounts(); }}>Reconcile</Button>
                        ) : null}
                      </div>
                    ) }
                  ]}
                  rows={admin.stockCounts || []}
                  empty="No stock counts yet. Click Refresh or start one."
                />
              </Card>

              <Card title={activeCountId ? `Count #${activeCountId} lines` : 'Count lines'} subtitle="Record the physical quantity for each product. Variance is calculated against system stock.">
                {!activeCountId ? <p className="muted">Select or create a count to record lines.</p> : (
                  <>
                    <form className="form-grid" onSubmit={async (event) => {
                      event.preventDefault();
                      const result = await admin.recordStockCountLine({
                        countId: Number(activeCountId),
                        productId: Number(countLine.productId),
                        countedQty: Number(countLine.countedQty)
                      });
                      if (result) {
                        setCountLine({ productId: '', countedQty: '' });
                        await admin.getStockCountLines(activeCountId);
                      }
                    }}>
                      <Field label="Product">
                        <Select value={countLine.productId} onChange={(event) => setCountLine({ ...countLine, productId: event.target.value })} required>
                          <option value="">Select product</option>
                          {admin.products.map((item) => <option key={item.id} value={item.id}>{displayProductName(item.name, item.size, item.colorway, item.brand)} ({item.sku})</option>)}
                        </Select>
                      </Field>
                      <Field label="Counted qty">
                        <Input type="number" min="0" step="any" value={countLine.countedQty} onChange={(event) => setCountLine({ ...countLine, countedQty: event.target.value })} required />
                      </Field>
                      <Button type="submit">Save line</Button>
                    </form>
                    <DataTable
                      sortable
                      columns={[
                        { key: 'sku', label: 'Code', render: (row) => <code className="code-chip">{row.sku}</code> },
                        { key: 'product_name', label: 'Item', render: (row) => displayProductName(row.product_name, row.size, row.colorway, row.brand) },
                        { key: 'system_qty', label: 'System' },
                        { key: 'counted_qty', label: 'Counted' },
                        { key: 'variance', label: 'Variance', render: (row) => <strong style={{ color: Number(row.variance) < 0 ? '#b42318' : Number(row.variance) > 0 ? '#b54708' : '#027a48' }}>{Number(row.variance) > 0 ? `+${row.variance}` : row.variance}</strong> },
                        { key: 'reconciled', label: 'Reconciled', render: (row) => row.reconciled ? <Badge tone="success">Yes</Badge> : <Badge tone="neutral">No</Badge> }
                      ]}
                      rows={admin.stockCountLines || []}
                      empty="No count lines recorded yet."
                    />
                  </>
                )}
              </Card>
            </>
          )}

          {stockView === 'on-hand' && (
            <Card
              title="Stock on hand"
              subtitle="Every item with a stock record, by branch. Edit a quantity straight from the table."
              actions={(
                <label className="stock-filter">
                  <Icon name="store" size={16} />
                  <Select
                    value={stockBranchId}
                    onChange={(event) => setStockBranchId(event.target.value)}
                    aria-label="Filter stock by branch"
                  >
                    <option value="">All branches</option>
                    {admin.branches.map((branch) => <option key={branch.id} value={branch.id}>{branch.name}</option>)}
                  </Select>
                </label>
              )}
            >
              {stockFormError ? (
                <div className="alert alert-error stock-error" role="alert">
                  <Icon name="alert" size={16} />
                  <span>{stockFormError}</span>
                </div>
              ) : null}
              <DataTable
                sortable
                columns={[
                  { key: 'branch', label: 'Branch', render: (row) => (
                    <span className="cell-with-icon"><Icon name="store" size={15} />{row.branch_name}</span>
                  ) },
                  { key: 'sku', label: 'Code', render: (row) => <code className="code-chip">{row.sku}</code> },
                  { key: 'name', label: 'Item', render: (row) => displayProductName(row.product_name, row.size, row.colorway, row.brand) },
                  {
                    key: 'qty',
                    label: 'On hand',
                    editable: true,
                    editValue: (row) => String(row.qty ?? 0),
                    editRender: (value, onChange) => (
                      <div className="qty-editor">
                        <button
                          type="button"
                          className="qty-step"
                          onClick={() => onChange(String(Math.max(0, Number(value || 0) - 1)))}
                          aria-label="Decrease quantity"
                        >
                          <Icon name="minus" size={14} />
                        </button>
                        <Input
                          type="number"
                          min="0"
                          step="any"
                          value={value ?? ''}
                          onChange={(event) => onChange(event.target.value)}
                          aria-label="Stock on hand"
                          autoFocus
                        />
                        <button
                          type="button"
                          className="qty-step"
                          onClick={() => onChange(String(Number(value || 0) + 1))}
                          aria-label="Increase quantity"
                        >
                          <Icon name="plus" size={14} />
                        </button>
                      </div>
                    ),
                    render: (row) => (
                      <span className={`qty-cell${row.qty <= row.low_at ? ' is-low' : ''}`}>
                        <Icon name="box" size={16} />
                        <strong>{row.qty}</strong>
                      </span>
                    )
                  },
                  { key: 'low', label: 'Reorder at', render: (row) => row.low_at },
                  { key: 'state', label: 'State', render: (row) => row.qty <= row.low_at
                    ? <Badge tone="warning"><Icon name="alert" size={13} /> Low</Badge>
                    : <Badge tone="success"><Icon name="check" size={13} /> OK</Badge> },
                  { key: 'action', label: '', render: (row, helpers) => stockActions(row, helpers) }
                ]}
                rows={stockRows}
                onSaveEdit={saveStockQty}
                empty={stockBranchId ? 'No stock records match your filters.' : 'No stock records yet.'}
              />
            </Card>
          )}
        </div>
      )}

      {admin.tab === 'Customers' && (
        <div className="stack">
          <Card title={editingCustomerId ? 'Edit customer' : 'Add customer'}>
            <form className="form-grid" onSubmit={async (event) => {
              event.preventDefault();
              if (editingCustomerId) {
                const done = await admin.updateCustomer({ ...customer, id: editingCustomerId });
                if (done) {
                  setEditingCustomerId(null);
                  setCustomer(blankCustomer);
                }
              } else {
                create(admin.createCustomer, customer, () => setCustomer(blankCustomer));
              }
            }}>
              <Field label="Name"><Input value={customer.name} onChange={(event) => setCustomer({ ...customer, name: event.target.value })} required /></Field>
              <Field label="Phone"><Input value={customer.phone} onChange={(event) => setCustomer({ ...customer, phone: event.target.value })} /></Field>
              <Field label="Email"><Input value={customer.email} onChange={(event) => setCustomer({ ...customer, email: event.target.value })} /></Field>
              <Field label="Credit limit (GH₵)"><Input type="number" min="0" step="0.01" value={customer.creditLimit} onChange={(event) => setCustomer({ ...customer, creditLimit: event.target.value })} /></Field>
              {!editingCustomerId ? (
                <>
                  <label className="check">
                    <input type="checkbox" checked={customer.consent} onChange={(event) => setCustomer({ ...customer, consent: event.target.checked })} />
                    Customer agrees that we may keep these details
                  </label>
                  <p className="muted">
                    We keep these details to record purchases and credit. We do not send marketing.
                    Customers can ask for a copy or deletion at the counter.
                  </p>
                </>
              ) : (
                <label className="check">
                  <input type="checkbox" checked={customer.active !== false} onChange={(event) => setCustomer({ ...customer, active: event.target.checked })} />
                  Customer active
                </label>
              )}
              <div className="row">
                <Button type="submit">{editingCustomerId ? 'Update customer' : 'Save customer'}</Button>
                {editingCustomerId && <Button type="button" variant="ghost" onClick={() => { setEditingCustomerId(null); setCustomer(blankCustomer); }}>Cancel</Button>}
              </div>
            </form>
          </Card>
          <Card title="Customers" subtitle="Edit name and contact details in the table; use Details for credit limit, tags and notes." actions={<Button variant="secondary" onClick={downloadCustomers}>Export JSON</Button>}>
            <DataTable
              sortable
              onSaveEdit={(row, draft) => admin.updateCustomer({
                id: row.id,
                name: draft.name,
                phone: draft.phone,
                email: draft.email,
                tags: row.tags,
                notes: row.notes,
                creditLimit: row.credit_limit ?? 0,
                active: row.active !== 0
              })}
              columns={[
                { key: 'name', label: 'Name', editable: true, render: (row) => row.name },
                { key: 'phone', label: 'Phone', editable: true, render: (row) => row.phone || '-' },
                { key: 'email', label: 'Email', editable: true, render: (row) => row.email || '-' },
                { key: 'status', label: 'Status', render: (row) => row.active === 0 ? <Badge>Inactive</Badge> : <Badge tone="success">Active</Badge> },
                { key: 'action', label: '', render: (row, helpers) => inlineActions(row, helpers, (
                  <>
                    <Button variant="ghost" onClick={() => {
                      setEditingCustomerId(row.id);
                      setCustomer({
                        name: row.name || '',
                        phone: row.phone || '',
                        email: row.email || '',
                        consent: Boolean(row.consent_at),
                        creditLimit: row.credit_limit ?? '',
                        tags: row.tags || '',
                        notes: row.notes || '',
                        active: row.active !== 0
                      });
                      window.scrollTo({ top: 0, behavior: 'smooth' });
                    }}>Details</Button>
                    <Button variant="ghost" onClick={() => {
                      if (row.active !== 0 && !window.confirm(`Deactivate ${row.name}?`)) return;
                      admin.updateCustomer({
                        id: row.id,
                        name: row.name,
                        phone: row.phone,
                        email: row.email,
                        tags: row.tags,
                        notes: row.notes,
                        creditLimit: row.credit_limit ?? 0,
                        active: row.active === 0
                      });
                    }}>{row.active === 0 ? 'Activate' : 'Deactivate'}</Button>
                  </>
                )) }
              ]}
              rows={filteredCustomers}
              empty="No customers yet."
            />
          </Card>
        </div>
      )}

      {admin.tab === 'Sales' && (
        <Card
          title="All sales"
          subtitle="Tap a receipt number to view or print it. Search by receipt, cashier or MoMo/card transaction ID."
          actions={<Button variant="secondary" onClick={() => setShowReceiptScanner(true)}>Scan receipt</Button>}
        >
          <DataTable
            sortable
            columns={[
              { key: 'receipt', label: 'Receipt', render: (row) => (
                <button type="button" className="link-button" onClick={() => openReceipt(row.receipt_no)} aria-label={`Open receipt ${row.receipt_no}`}>
                  {row.receipt_no}
                </button>
              ) },
              { key: 'time', label: 'Time', render: (row) => dateTime(row.created_at) },
              { key: 'branch', label: 'Branch', render: (row) => row.branch_name },
              { key: 'cashier', label: 'Cashier', render: (row) => row.cashier_name },
              { key: 'payment', label: 'Payment', render: (row) => row.payment_method },
              { key: 'transaction', label: 'Transaction ID', render: (row) => row.transaction_ref || <span className="muted">-</span> },
              { key: 'total', label: 'Total', render: (row) => money(row.total) }
            ]}
            rows={filteredSales}
            empty="No sales recorded."
          />
        </Card>
      )}

      {admin.tab === 'Online orders' && (
        <div className="stack">
          <Card
            title="Online orders"
            subtitle="Orders paid through Paystack appear here. When payment succeeds, stock is reduced and a receipt is created automatically. If stock changed after payment, retry fulfilment so the sale is recorded."
            actions={(
              <div className="row" style={{ gap: 8, flexWrap: 'wrap' }}>
                <Select
                  value={orderStatusFilter}
                  onChange={(event) => setOrderStatusFilter(event.target.value)}
                  aria-label="Filter online orders by status"
                  style={{ minWidth: 150 }}
                >
                  <option value="all">All orders</option>
                  <option value="needs_action">Needs action{needsActionCount ? ` (${needsActionCount})` : ''}</option>
                  <option value="paid">Paid</option>
                  <option value="pending">Pending</option>
                  <option value="failed">Failed</option>
                </Select>
              </div>
            )}
          >
            <DataTable
              sortable
              columns={[
                { key: 'reference', label: 'Reference', render: (row) => <code>{row.reference}</code> },
                { key: 'time', label: 'Placed', render: (row) => dateTime(row.created_at) },
                { key: 'customer', label: 'Customer', render: (row) => row.customer_name },
                { key: 'delivery', label: 'Delivery', render: (row) => row.delivery_option },
                {
                  key: 'status',
                  label: 'Status',
                  render: (row) => {
                    if (row.sale_id) return <Badge tone="success">Fulfilled</Badge>;
                    if (row.status === 'paid') return <Badge tone="warning">Needs action</Badge>;
                    if (row.status === 'failed') return <Badge tone="danger">Failed</Badge>;
                    return <Badge>{row.status}</Badge>;
                  }
                },
                { key: 'receipt', label: 'Receipt', render: (row) => row.receipt_no || <span className="muted">-</span> },
                { key: 'total', label: 'Total', render: (row) => money(row.total) },
                {
                  key: 'actions',
                  label: '',
                  render: (row) => (
                    <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
                      <Button variant="ghost" onClick={() => openOrderDetail(row)}>Details</Button>
                      {row.needsAction && (
                        <Button variant="secondary" onClick={() => admin.fulfillOnlineOrder(row.reference)}>
                          Retry fulfilment
                        </Button>
                      )}
                    </div>
                  )
                }
              ]}
              rows={filteredOnlineOrders}
              empty={admin.onlineOrders.length ? 'No orders match this filter.' : 'No online orders yet.'}
            />
          </Card>
        </div>
      )}

      {admin.tab === 'Staff' && (
        <div className="stack">
          <Card title={editingUserId ? 'Edit staff' : 'Add staff'}>
            <form className="form-grid" onSubmit={async (event) => {
              event.preventDefault();
              if (editingUserId) {
                const done = await admin.updateUser({ ...staff, id: editingUserId });
                if (done) {
                  setEditingUserId(null);
                  setStaff(blankUser);
                }
              } else {
                create(admin.createUser, staff, () => setStaff(blankUser));
              }
            }}>
              <Field label="Name"><Input value={staff.name} onChange={(event) => setStaff({ ...staff, name: event.target.value })} required /></Field>
              <Field label="Username"><Input value={staff.username} onChange={(event) => setStaff({ ...staff, username: event.target.value })} required /></Field>
              <Field label="Role">
                <Select value={staff.role} onChange={(event) => setStaff({ ...staff, role: event.target.value })}>
                  <option value="cashier">Cashier</option>
                  <option value="admin">Admin</option>
                </Select>
              </Field>
              <Field label="Branch">
                <Select value={staff.branchId} onChange={(event) => setStaff({ ...staff, branchId: event.target.value })}>
                  <option value="">Select branch</option>
                  {admin.branches.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
                </Select>
              </Field>
              <Field label="PIN (cashiers)" hint={editingUserId ? 'Leave blank to keep current PIN' : ''}><Input value={staff.pin} onChange={(event) => setStaff({ ...staff, pin: event.target.value })} /></Field>
              <Field label={editingUserId ? 'New password (optional)' : 'Password (optional)'} hint={editingUserId ? 'Leave blank to keep current password' : ''}><Input type="password" value={staff.password} onChange={(event) => setStaff({ ...staff, password: event.target.value })} /></Field>
              {editingUserId && (
                <label className="check">
                  <input type="checkbox" checked={staff.active !== false} onChange={(event) => setStaff({ ...staff, active: event.target.checked })} />
                  Staff active
                </label>
              )}
              <div className="row">
                <Button type="submit">{editingUserId ? 'Update staff' : 'Save staff'}</Button>
                {editingUserId && <Button type="button" variant="ghost" onClick={() => { setEditingUserId(null); setStaff(blankUser); }}>Cancel</Button>}
              </div>
            </form>
          </Card>
          <Card title="Staff" subtitle="Edit details in the table; use Details to set a new PIN or password.">
            <DataTable
              sortable
              onSaveEdit={(row, draft) => admin.updateUser({
                id: row.id,
                name: draft.name,
                username: draft.username,
                role: draft.role,
                branchId: draft.branchId,
                active: row.active
              })}
              columns={[
                { key: 'name', label: 'Name', editable: true, render: (row) => row.name },
                { key: 'username', label: 'Username', editable: true, render: (row) => row.username },
                { key: 'role', label: 'Role', editable: true,
                  editValue: (row) => row.role || 'cashier',
                  editRender: (value, onChange) => (
                    <Select value={value} onChange={(event) => onChange(event.target.value)} aria-label="Edit role">
                      <option value="cashier">Cashier</option>
                      <option value="admin">Admin</option>
                    </Select>
                  ),
                  render: (row) => <Badge>{row.role}</Badge> },
                { key: 'branch', label: 'Branch', editable: true,
                  editValue: (row) => row.branch_id ? String(row.branch_id) : '',
                  editRender: (value, onChange) => (
                    <Select value={value} onChange={(event) => onChange(event.target.value)} aria-label="Edit branch">
                      <option value="">All branches</option>
                      {admin.branches.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
                    </Select>
                  ),
                  render: (row) => admin.branches.find((b) => b.id === row.branch_id)?.name || 'All' },
                { key: 'status', label: 'Status', render: (row) => row.active ? <Badge tone="success">Active</Badge> : <Badge>Inactive</Badge> },
                { key: 'action', label: '', render: (row, helpers) => inlineActions(row, helpers, (
                  <>
                    <Button variant="ghost" onClick={() => {
                      setEditingUserId(row.id);
                      setStaff({
                        name: row.name || '',
                        username: row.username || '',
                        role: row.role || 'cashier',
                        branchId: row.branch_id ? String(row.branch_id) : '',
                        pin: '',
                        password: '',
                        active: Boolean(row.active)
                      });
                      window.scrollTo({ top: 0, behavior: 'smooth' });
                    }}>Details</Button>
                    <Button variant="ghost" onClick={() => {
                      if (row.active && !window.confirm(`Deactivate ${row.name}? They will no longer be able to sign in.`)) return;
                      admin.updateUser({
                        id: row.id,
                        name: row.name,
                        username: row.username,
                        role: row.role,
                        branchId: row.branch_id,
                        active: !row.active
                      });
                    }}>{row.active ? 'Deactivate' : 'Activate'}</Button>
                    <Button variant="ghost" onClick={() => {
                      if (!window.confirm(`Reset ${row.name}'s ${row.role === 'admin' ? 'password' : 'PIN'}? A temporary value will be generated.`)) return;
                      admin.resetCredentials(row.id);
                    }}>Reset credentials</Button>
                  </>
                )) }
              ]}
              rows={filteredUsers}
              empty="No staff yet."
            />
          </Card>
        </div>
      )}

      {admin.tab === 'Branches' && (
        <div className="stack">
          <Card title="Add branch" subtitle="Edit existing branches right in the table below.">
            <form className="form-grid" onSubmit={async (event) => {
              event.preventDefault();
              create(admin.createBranch, branch, () => setBranch(blankBranch));
            }}>
              <Field label="Name"><Input value={branch.name} onChange={(event) => setBranch({ ...branch, name: event.target.value })} required /></Field>
              <Field label="Code"><Input value={branch.code} onChange={(event) => setBranch({ ...branch, code: event.target.value })} /></Field>
              <div className="row">
                <Button type="submit">Save branch</Button>
              </div>
            </form>
          </Card>
          <Card title="Branches">
            <DataTable
              sortable
              onSaveEdit={(row, draft) => admin.updateBranch({
                id: row.id,
                name: draft.name,
                code: draft.code,
                active: draft.active
              })}
              columns={[
                { key: 'name', label: 'Name', editable: true, render: (row) => row.name },
                { key: 'code', label: 'Code', editable: true, render: (row) => row.code },
                { key: 'active', label: 'Status', editable: true,
                  editValue: (row) => Boolean(row.active),
                  editRender: (value, onChange) => (
                    <label className="check">
                      <input type="checkbox" checked={Boolean(value)} onChange={(event) => onChange(event.target.checked)} />
                      Active
                    </label>
                  ),
                  render: (row) => row.active ? <Badge tone="success">Active</Badge> : <Badge>Inactive</Badge> },
                { key: 'action', label: '', render: (row, helpers) => inlineActions(row, helpers) }
              ]}
              rows={filteredBranches}
              empty="No branches yet."
            />
          </Card>
        </div>
      )}

      {admin.tab === 'Outbox' && (
        <div className="stack">
          <Card title="Notification outbox" subtitle="Sale and order events recorded for owner alerts. Delivery status is shown per event.">
            <DataTable
              sortable
              columns={[
                { key: 'id', label: 'ID', render: (row) => row.id },
                { key: 'type', label: 'Event', render: (row) => row.event_type },
                { key: 'entity', label: 'Sale', render: (row) => row.entity_id },
                { key: 'status', label: 'Status', render: (row) => <Badge tone="warning">{row.status}</Badge> },
                { key: 'created', label: 'Created', render: (row) => dateTime(row.created_at) }
              ]}
              rows={filteredOutbox}
              empty="No events yet."
            />
          </Card>
          <Card title="Audit log">
            <DataTable
              sortable
              columns={[
                { key: 'time', label: 'Time', render: (row) => dateTime(row.created_at) },
                { key: 'user', label: 'User', render: (row) => row.user_name || 'Installer' },
                { key: 'action', label: 'Action', render: (row) => row.action },
                { key: 'entity', label: 'Record', render: (row) => `${row.entity} #${row.entity_id}` }
              ]}
              rows={filteredAudit}
              empty="No activity yet."
            />
          </Card>
        </div>
      )}

      {admin.tab === 'Insights' && (
        <div className="stack">
          <div className="metric-grid insight-metric-grid">
            <button type="button" className="metric insight-metric-button" onClick={() => openInsightDetails('shop_view', 'Shop views')}>
              <span>Shop views</span>
              <strong>{analyticsByName('shop_view')}</strong>
              <small>View records</small>
            </button>
            <button type="button" className="metric insight-metric-button" onClick={() => openInsightDetails('product_open', 'Product opens')}>
              <span>Product opens</span>
              <strong>{analyticsByName('product_open')}</strong>
              <small>View records</small>
            </button>
            <button type="button" className="metric insight-metric-button" onClick={() => openInsightDetails('add_to_cart', 'Added to bag')}>
              <span>Add to bag</span>
              <strong>{analyticsByName('add_to_cart')}</strong>
              <small>View records</small>
            </button>
            <button type="button" className="metric insight-metric-button" onClick={() => openSalesDetails('Paid orders')}>
              <span>Paid orders</span>
              <strong>{admin.analytics?.salesTotals?.orders || 0}</strong>
              <small>POS and online, view orders</small>
            </button>
            <button type="button" className="metric insight-metric-button" onClick={() => openSalesDetails('Sales revenue')}>
              <span>Sales revenue</span>
              <strong>{money(admin.analytics?.salesTotals?.revenue || 0)}</strong>
              <small>POS and online, view orders</small>
            </button>
          </div>

          <Card title="Daily sales" subtitle={`POS and online revenue over the last ${admin.analytics?.windowDays || 14} days.`}>
            <SalesLineChart
              salesDaily={admin.analytics?.salesDaily || []}
              windowDays={admin.analytics?.windowDays || 14}
            />
            <div className="insight-channel-summary">
              <span>In-store <strong>{money(admin.analytics?.salesTotals?.posRevenue || 0)}</strong></span>
              <span>Online <strong>{money(admin.analytics?.salesTotals?.onlineRevenue || 0)}</strong></span>
              <span>{admin.analytics?.salesTotals?.posOrders || 0} in-store orders</span>
              <span>{admin.analytics?.salesTotals?.onlineOrders || 0} online orders</span>
            </div>
          </Card>

          <Card title="Storefront activity" subtitle="Select an event count to inspect the individual records.">
            {(() => {
              const totals = admin.analytics?.totals || [];
              const max = Math.max(1, ...totals.map((r) => Number(r.events) || 0));
              return (
                <div className="insight-event-chart">
                  {totals.length === 0 && <p className="muted">No storefront events yet.</p>}
                  {totals.map((row) => {
                    const value = Number(row.events) || 0;
                    const pct = Math.max(value ? 8 : 0, Math.round((value / max) * 100));
                    return (
                      <button
                        type="button"
                        className="insight-event-bar"
                        key={row.eventName}
                        onClick={() => openInsightDetails(row.eventName, String(row.eventName).replace(/_/g, ' '))}
                        aria-label={`View ${value} ${String(row.eventName).replace(/_/g, ' ')} events`}
                      >
                        <strong className="insight-event-count">{value}</strong>
                        <span className="insight-event-track" aria-hidden="true">
                          <span className="insight-event-fill" style={{ height: `${pct}%` }} />
                        </span>
                        <span className="insight-event-label">{String(row.eventName).replace(/_/g, ' ')}</span>
                        <small className="muted">{Number(row.sessions) || 0} sessions</small>
                      </button>
                    );
                  })}
                </div>
              );
            })()}
          </Card>

          <Card title="Most purchased products" subtitle="Ranked by units sold across in-store and online orders.">
            {(() => {
              const rows = admin.analytics?.topPurchased || [];
              return rows.length === 0 ? (
                <p className="muted">No purchases in this period yet.</p>
              ) : (
                <div className="insight-purchases">
                  {rows.map((row) => (
                    <article className="insight-purchase-row" key={`${row.sku}-${row.size}-${row.name}`}>
                      <div>
                        <strong>{row.name}</strong>
                        <small className="muted">{[row.sku, row.size ? `Size ${row.size}` : ''].filter(Boolean).join(' · ') || 'Product details unavailable'}</small>
                      </div>
                      <div className="insight-purchase-numbers">
                        <strong>{row.qtySold} sold</strong>
                        <small>{row.posQty} in-store · {row.onlineQty} online</small>
                      </div>
                      <div className="insight-purchase-revenue">
                        <strong>{money(row.revenue)}</strong>
                        <small className="muted">Product revenue</small>
                      </div>
                    </article>
                  ))}
                </div>
              );
            })()}
          </Card>

          <Card title="Top products by interest" subtitle="Based on product opens, add-to-bag and support clicks.">
            {(() => {
              const rows = admin.analytics?.topProducts || [];
              const max = Math.max(1, ...rows.map((r) => Number(r.events) || 0));
              return (
                <div className="insight-bars">
                  {rows.length === 0 && <p className="muted">No product events yet.</p>}
                  {rows.map((row) => {
                    const value = Number(row.events) || 0;
                    const pct = Math.max(4, Math.round((value / max) * 100));
                    return (
                      <div className="insight-bar-row" key={`${row.productId}-${row.sku}`}>
                        <div className="insight-bar-label">
                          <span>{row.name} <span className="muted">({row.sku || 'no SKU'})</span></span>
                          <strong>{value}</strong>
                        </div>
                        <div className="insight-bar-track" aria-hidden="true">
                          <div className="insight-bar-fill alt" style={{ width: `${pct}%` }} />
                        </div>
                      </div>
                    );
                  })}
                </div>
              );
            })()}
          </Card>

          <Card title="Spool reports" subtitle="Download reports for your records, accounting, or review.">
            <div className="report-actions">
              <Button type="button" variant="secondary" onClick={() => downloadReport('sales')}>Export sales (CSV)</Button>
              <Button type="button" variant="secondary" onClick={() => downloadReport('online-orders')}>Export online orders (CSV)</Button>
              <Button type="button" variant="secondary" onClick={() => downloadReport('stock')}>Export stock (CSV)</Button>
              <Button type="button" variant="secondary" onClick={() => downloadReport('customers')}>Export customers (CSV)</Button>
              <Button type="button" variant="ghost" onClick={() => window.print()}>Print this page</Button>
            </div>
            <p className="muted small" style={{ marginTop: 10 }}>
              Reports are exported as CSV files you can open in Excel or Google Sheets. Customer exports include contact details, so handle them carefully.
            </p>
          </Card>

          {insightDetail && (
            <Modal title={insightDetail.title} onClose={() => setInsightDetail(null)}>
              {insightDetailLoading ? (
                <p className="muted">Loading records...</p>
              ) : insightDetailError ? (
                <p className="field-error" role="alert">{insightDetailError}</p>
              ) : (
                <>
                  <p className="muted insight-detail-summary">
                    Showing {insightDetail.rows.length} of {insightDetail.total} {insightDetail.type === 'sales' ? 'orders' : 'events'} in the last {admin.analytics?.windowDays || 14} days.
                  </p>
                  <div className="insight-detail-list">
                    {insightDetail.type === 'sales' ? insightDetail.rows.map((sale) => (
                      <article className="insight-detail-record" key={sale.saleId}>
                        <header>
                          <div>
                            <strong>{sale.receiptNo || `Sale #${sale.saleId}`}</strong>
                            <span className={`insight-channel-tag ${sale.channel}`}>{sale.channel === 'online' ? 'Online' : 'In-store'}</span>
                          </div>
                          <strong>{money(sale.total)}</strong>
                        </header>
                        <small className="muted">{dateTime(sale.createdAt)}</small>
                        {sale.items.length > 0 ? (
                          <ul>
                            {sale.items.map((item, index) => (
                              <li key={`${item.sku}-${item.size}-${index}`}>
                                {item.name}{item.size ? `, size ${item.size}` : ''} × {item.qty}
                              </li>
                            ))}
                          </ul>
                        ) : <p className="muted small">No item details recorded for this order.</p>}
                      </article>
                    )) : insightDetail.rows.map((row) => (
                      <article className="insight-detail-record" key={row.id}>
                        <header><strong>{row.productName || insightDetail.title}</strong><small>{dateTime(row.createdAt)}</small></header>
                        <p className="muted">
                          {[row.sku, row.size ? `Size ${row.size}` : '', row.category].filter(Boolean).join(' · ') || 'Storefront event'}
                        </p>
                        {row.meta && (
                          <small className="muted">
                            {Object.entries(row.meta).map(([key, value]) => `${key.replace(/_/g, ' ')}: ${value}`).join(' · ')}
                          </small>
                        )}
                      </article>
                    ))}
                    {insightDetail.rows.length === 0 && <p className="muted">No records found for this period.</p>}
                  </div>
                </>
              )}
            </Modal>
          )}
        </div>
      )}

      {admin.tab === 'Shop settings' && (
        <div className="stack">
          <Card title="Storefront" subtitle="Public shop details, delivery fees and online payment settings.">
            <form
              className="form-grid"
              onSubmit={(event) => {
                event.preventDefault();
                admin.updateShopSettings({
                  companyName: shopForm.companyName,
                  whatsappNumber: shopForm.whatsappNumber,
                  posterImageUrl: shopForm.posterImageUrl || null,
                  deliveryOptions: (shopForm.deliveryOptions || [])
                    .map((option) => ({
                      label: formatDeliveryLabel(String(option.label || '').trim()),
                      fee: Number(option.fee) || 0,
                      mode: option.mode === 'quote' ? 'quote' : 'flat'
                    }))
                    .filter((option) => option.label),
                  onlinePaymentsEnabled: shopForm.onlinePaymentsEnabled,
                  fulfilmentBranchId: shopForm.fulfilmentBranchId
                    ? Number(shopForm.fulfilmentBranchId)
                    : null
                });
              }}
            >
              <Field label="Company name" hint="Used on the shop and receipts.">
                <Input
                  value={shopForm.companyName}
                  onChange={(event) => setShopForm((current) => ({ ...current, companyName: event.target.value }))}
                  maxLength={80}
                  required
                />
              </Field>
              <Field
                label="Support WhatsApp number"
                hint="Optional support contact only. Orders are paid online. Include the country code; a Ghana 0… number is converted to 233… automatically."
              >
                <Input
                  type="tel"
                  value={shopForm.whatsappNumber}
                  onChange={(event) => setShopForm((current) => ({ ...current, whatsappNumber: event.target.value }))}
                  placeholder="024 123 4567 or +233 24 123 4567"
                  maxLength={30}
                />
              </Field>
              <Field
                label="Delivery options"
                hint="Set a fixed fee for delivery zones. If the fee depends on the address, choose Fee shared before delivery. Pickup can stay at GHS 0."
              >
                <div className="delivery-options-editor">
                  {(shopForm.deliveryOptions || []).map((option, index) => (
                    <div className="delivery-option-row" key={`delivery-option-${index}`}>
                      <Input
                        value={option.label}
                        onChange={(event) => {
                          const value = event.target.value;
                          setShopForm((current) => {
                            const next = [...(current.deliveryOptions || [])];
                            next[index] = { ...next[index], label: value };
                            return { ...current, deliveryOptions: next };
                          });
                        }}
                        placeholder="e.g. Delivery in Accra"
                        aria-label={`Delivery option ${index + 1} label`}
                      />
                      <Select
                        value={option.mode === 'quote' ? 'quote' : 'flat'}
                        onChange={(event) => {
                          const mode = event.target.value === 'quote' ? 'quote' : 'flat';
                          setShopForm((current) => {
                            const next = [...(current.deliveryOptions || [])];
                            next[index] = { ...next[index], mode, fee: mode === 'quote' ? 0 : (Number(next[index].fee) || 0) };
                            return { ...current, deliveryOptions: next };
                          });
                        }}
                        aria-label={`Delivery option ${index + 1} fee type`}
                      >
                        <option value="flat">Flat fee</option>
                        <option value="quote">Fee shared before delivery</option>
                      </Select>
                      <Input
                        type="number"
                        min="0"
                        step="0.01"
                        value={option.mode === 'quote' ? 0 : (option.fee ?? 0)}
                        disabled={option.mode === 'quote'}
                        onChange={(event) => {
                          const value = event.target.value;
                          setShopForm((current) => {
                            const next = [...(current.deliveryOptions || [])];
                            next[index] = { ...next[index], fee: value === '' ? '' : Number(value) };
                            return { ...current, deliveryOptions: next };
                          });
                        }}
                        placeholder="0.00"
                        aria-label={`Delivery option ${index + 1} fee`}
                      />
                      <Button
                        type="button"
                        variant="ghost"
                        onClick={() => setShopForm((current) => ({
                          ...current,
                          deliveryOptions: (current.deliveryOptions || []).filter((_, i) => i !== index)
                        }))}
                        aria-label={`Remove delivery option ${index + 1}`}
                      >
                        Remove
                      </Button>
                    </div>
                  ))}
                  <div>
                    <Button
                      type="button"
                      variant="secondary"
                      onClick={() => setShopForm((current) => ({
                        ...current,
                        deliveryOptions: [...(current.deliveryOptions || []), { label: '', fee: 0, mode: 'flat' }]
                      }))}
                    >
                      Add delivery option
                    </Button>
                  </div>
                  <small className="muted">The customer pays for the items now. Share the delivery fee before the order is sent out.</small>
                </div>
              </Field>
              <Field
                label="Online fulfilment branch"
                hint="Paid online orders reduce stock and record their sale against this branch."
              >
                <Select
                  value={shopForm.fulfilmentBranchId}
                  onChange={(event) => setShopForm((current) => ({ ...current, fulfilmentBranchId: event.target.value }))}
                >
                  <option value="">Use the first active branch</option>
                  {admin.branches.filter((row) => Number(row.active) === 1).map((row) => (
                    <option key={row.id} value={row.id}>{row.name}</option>
                  ))}
                </Select>
              </Field>
              <Field label="Online payments" hint="Turn this off to hide Paystack checkout while you update prices or stock.">
                <label className="row" style={{ gap: 8, alignItems: 'center' }}>
                  <input
                    type="checkbox"
                    checked={shopForm.onlinePaymentsEnabled}
                    onChange={(event) => setShopForm((current) => ({ ...current, onlinePaymentsEnabled: event.target.checked }))}
                  />
                  <span>Accept online payments through Paystack</span>
                </label>
              </Field>
              <Field label="Storefront poster" hint="Recommended: 1920 × 800 px (12:5 landscape). Keep text and key subjects near the centre because the hero crops differently on phones. Leave blank to use the default poster.">
                <ImagePicker
                  value={shopForm.posterImageUrl}
                  onChange={(imageUrl) => setShopForm((current) => ({ ...current, posterImageUrl: imageUrl }))}
                  onError={setImageError}
                />
              </Field>
              <div className="row-between">
                <Button type="submit">Save shop settings</Button>
                <a href="/shop" target="_blank" rel="noopener noreferrer">Open the storefront ↗</a>
              </div>
            </form>
          </Card>

          <Card title="Payments and owner alerts" subtitle="Paystack handles payments. Termii sends owner sale alerts by WhatsApp or SMS.">
            {admin.shopSettings.paymentsConfigured ? (
              <div className="alert alert-success" role="status">
                Paystack is connected in <strong>{admin.shopSettings.paymentsMode === 'live' ? 'live' : 'test'}</strong> mode.
                {admin.shopSettings.paymentsMode !== 'live' && ' Test payments do not move real money.'}
              </div>
            ) : (
              <div className="alert alert-warn" role="status">
                Paystack is not connected. Add <code>PAYSTACK_SECRET_KEY</code> to the server environment (Vercel Production for deployment),
                then redeploy. Online checkout stays disabled until the server key is available.
              </div>
            )}
            <p className="muted">
              Add this webhook URL in your Paystack dashboard and set its signing secret as <code>PAYSTACK_WEBHOOK_SIGNING_SECRET</code> in the server environment:
              <br />
              <code>{'<your-domain>'}/api/shop/paystack/webhook</code>
            </p>
            <p className="muted">
              Set <code>APP_URL</code> to your public site URL. This app uses Paystack's hosted checkout, so the server-side secret key is required; a public key is not used.
            </p>
            <div className="divider" />
            <div className="stack" style={{ gap: 6 }}>
              <strong>Owner alerts (Termii)</strong>
              <p className="muted small" style={{ margin: 0 }}>
                {admin.shopSettings?.notifications?.termiiConfigured
                  ? `Termii is configured for ${admin.shopSettings.notifications.channel || 'whatsapp'} alerts.`
                  : 'Termii is not configured. Set TERMII_API_KEY and TERMII_SENDER_ID on the server.'}
              </p>
              <p className="muted small" style={{ margin: 0 }}>
                {admin.shopSettings?.notifications?.ownerNumberConfigured
                  ? 'Owner number is configured.'
                  : 'Set OWNER_NOTIFY_NUMBER on the server to receive sale alerts.'}
              </p>
              <p className="muted small" style={{ margin: 0 }}>
                <strong>Email (Resend)</strong>:{' '}
                {admin.shopSettings?.notifications?.emailConfigured
                  ? `configured for ${admin.shopSettings.notifications.ownerEmail || 'owner email'}.`
                  : 'not configured. Set RESEND_API_KEY and OWNER_NOTIFY_EMAIL for owner email alerts and customer receipts.'}
              </p>
              <div className="actions">
                <Button
                  type="button"
                  variant="ghost"
                  onClick={() => admin.sendTestEmail({})}
                  disabled={!admin.shopSettings?.notifications?.emailConfigured}
                >
                  Send test email
                </Button>
              </div>
              <p className="muted small" style={{ margin: 0 }}>
                {admin.shopSettings?.notifications?.enabled ? 'Owner notifications are enabled.' : 'Owner notifications are disabled (OWNER_NOTIFICATIONS_ENABLED=0).'}
              </p>
            </div>
          </Card>

          <Card title="Online order SOP" subtitle="How staff handle paid online orders.">
            <ol className="shop-sop">
              <li><strong>Payment is collected by Paystack.</strong> Never ask a customer for card or MoMo PIN details in chat.</li>
              <li><strong>Check the Online orders tab.</strong> A paid order automatically creates a receipt and reduces stock in the fulfilment branch.</li>
              <li><strong>Retry only fulfilment, never the charge.</strong> If the status says <em>Needs action</em>, restock or transfer stock, then press <strong>Retry fulfilment</strong>.</li>
              <li><strong>Open the order details.</strong> Use <strong>Details</strong> to see the customer phone, email, delivery address, note and exact line items before packing.</li>
              <li><strong>Prepare the pair.</strong> Match the exact SKU and EU size on the order, then pack it with the receipt.</li>
              <li><strong>Hand over or dispatch.</strong> Confirm the delivery choice, fee, address and phone number from the order before closing it. Customers can track the same order at <code>/shop/track</code> with their reference and email.</li>
            </ol>
          </Card>
        </div>
      )}
      {orderDetail && (
        <Modal title={`Online order ${orderDetail.reference}`} onClose={() => setOrderDetail(null)}>
          <div className="shop-order-detail">
            {orderDetailLoading && <p className="muted">Loading order details…</p>}
            {orderDetailError && <div className="alert alert-error" role="alert">{orderDetailError}</div>}
            <div className="shop-track-head">
              <span className="shop-eyebrow">{dateTime(orderDetail.createdAt)}</span>
              <span className={`shop-track-status ${
                orderDetail.sale_id ? 'success'
                  : orderDetail.status === 'paid' ? 'warning'
                    : orderDetail.status === 'failed' ? 'danger' : ''
              }`}>
                {orderDetail.sale_id ? 'Fulfilled'
                  : orderDetail.status === 'paid' ? 'Needs action'
                    : orderDetail.status}
              </span>
            </div>
            <div className="shop-order-meta">
              <div><span>Customer</span><strong>{orderDetail.customerName}</strong></div>
              <div>
                <span>Phone</span>
                <strong>
                  {orderDetail.customerPhone
                    ? <a href={`tel:${String(orderDetail.customerPhone).replace(/[^\d+]/g, '')}`}>{orderDetail.customerPhone}</a>
                    : '-'}
                </strong>
              </div>
              <div>
                <span>Email</span>
                <strong>
                  {orderDetail.customerEmail
                    ? <a href={`mailto:${orderDetail.customerEmail}`}>{orderDetail.customerEmail}</a>
                    : '-'}
                </strong>
              </div>
              <div><span>Fulfilment branch</span><strong>{orderDetail.branchName || '-'}</strong></div>
              <div><span>Delivery</span><strong>{formatDeliveryLabel(orderDetail.deliveryOption)}</strong></div>
              <div><span>Delivery fee</span><strong>{orderDetail.deliveryFeeStatus === 'quoted' ? 'Fee shared before delivery' : (Number(orderDetail.deliveryFee) > 0 ? money(orderDetail.deliveryFee) : 'Free')}</strong></div>
              <div><span>Address</span><strong>{orderDetail.deliveryAddress || 'Pickup / not provided'}</strong></div>
              <div><span>Payment</span><strong>{orderDetail.paymentChannel ? String(orderDetail.paymentChannel).replace(/_/g, ' ') : 'Paystack'}</strong></div>
              <div><span>Paystack reference</span><strong>{orderDetail.paymentReference || '-'}</strong></div>
              <div><span>Paid at</span><strong>{orderDetail.paidAt ? dateTime(orderDetail.paidAt) : '-'}</strong></div>
              <div>
                <span>Receipt</span>
                <strong>
                  {orderDetail.receiptNo
                    ? <button type="button" className="link-button" onClick={() => openReceipt(orderDetail.receiptNo)}>{orderDetail.receiptNo}</button>
                    : '-'}
                </strong>
              </div>
            </div>

            {orderDetail.note && (
              <p className="muted"><strong>Customer note:</strong> {orderDetail.note}</p>
            )}
            {orderDetail.message && (
              <div className="alert alert-warn" role="status">{orderDetail.message}</div>
            )}

            <h3>Items</h3>
            <div className="shop-preview-lines">
              {(orderDetail.lines || []).map((line) => (
                <div className="shop-preview-row" key={`${line.sku}-${line.size || ''}`}>
                  <span>
                    <strong>{line.qty} × {line.name}</strong>
                    <small>{line.size ? `Size: ${line.size}` : 'One size'} · {line.sku}</small>
                  </span>
                  <strong>{money(line.lineTotal)}</strong>
                </div>
              ))}
              {!orderDetailLoading && !(orderDetail.lines || []).length && (
                <p className="muted">No line items were recorded for this order.</p>
              )}
            </div>
            <div className="shop-summary-row">
              <span>Subtotal</span>
              <strong>{money(orderDetail.subtotal)}</strong>
            </div>
            <div className="shop-summary-row">
              <span>Delivery</span>
              <strong>{Number(orderDetail.deliveryFee) > 0 ? money(orderDetail.deliveryFee) : 'Free'}</strong>
            </div>
            <div className="shop-summary-total">
              <span>Total</span>
              <strong>{money(orderDetail.total)}</strong>
            </div>

            <div className="row" style={{ gap: 8, flexWrap: 'wrap' }}>
              {orderDetail.needsAction && (
                <Button onClick={() => retryOrderFromDetail(orderDetail.reference)}>
                  Retry fulfilment
                </Button>
              )}
              {orderDetail.receiptNo && (
                <Button variant="secondary" onClick={() => openReceipt(orderDetail.receiptNo)}>
                  Open receipt
                </Button>
              )}
              <Button variant="ghost" onClick={() => setOrderDetail(null)}>Close</Button>
            </div>
          </div>
        </Modal>
      )}

      {scanTarget && (
        <ScannerModal
          title={scanTarget.title}
          hint={scanTarget.hint || 'Point the camera at the barcode, or type it below. The first scan fills the field.'}
          onClose={() => setScanTarget(null)}
          onDetect={(code) => {
            scanTarget.apply(code);
            setScanTarget(null);
          }}
        />
      )}

      {labelProduct && (
        <Modal title="Product label" onClose={() => setLabelProduct(null)}>
          <div className="print-area label">
            <Barcode
              value={labelBarcode?.value}
              format={labelBarcode?.format}
              height={64}
              width={2}
              alt={`Barcode for ${labelProduct.sku}`}
            />
            <strong>{displayProductName(labelProduct.name, labelProduct.size, labelProduct.colorway, labelProduct.brand)}</strong>
            <span className="label-price">{money(labelProduct.price)}</span>
            <small>{labelProduct.sku}</small>
          </div>
          <p className="muted no-print">
            {labelBarcode?.source === 'manufacturer'
              ? 'This shelf tag reprints the manufacturer barcode from the shoe box. Any barcode scanner reads it at the till or in Admin.'
              : 'No manufacturer barcode is saved, so this tag prints a Code 128 barcode of the item code. Add the barcode from the box in the product form when you have it.'}
          </p>
          <div className="row no-print">
            <Button onClick={() => window.print()}>Print label</Button>
            <Button variant="ghost" onClick={() => setLabelProduct(null)}>Close</Button>
          </div>
        </Modal>
      )}

      {showLabelSheet && (
        <Modal title={`Label sheet - ${filteredProducts.length} item${filteredProducts.length === 1 ? '' : 's'}`} onClose={() => setShowLabelSheet(false)}>
          <p className="muted no-print">One barcode label per item, using the current search filter. Manufacturer barcode where saved, otherwise a Code 128 item-code barcode. Print on A4 and cut along the gaps.</p>
          <div className="print-area label-sheet">
            {filteredProducts.map((row) => {
              const code = productLabelBarcode(row);
              return (
                <div className="label" key={row.id}>
                  <Barcode value={code?.value} format={code?.format} height={44} width={1.5} alt={`Barcode for ${row.sku}`} />
                  <strong>{displayProductName(row.name, row.size, row.colorway, row.brand)}</strong>
                  <span className="label-price">{money(row.price)}</span>
                  <small>{row.sku}</small>
                </div>
              );
            })}
            {!filteredProducts.length && <p className="muted">No products match the current filter.</p>}
          </div>
          <div className="row no-print">
            <Button onClick={() => window.print()} disabled={!filteredProducts.length}>Print sheet</Button>
            <Button variant="ghost" onClick={() => setShowLabelSheet(false)}>Close</Button>
          </div>
        </Modal>
      )}

      {showReceiptScanner && (
        <ScannerModal
          title="Scan a receipt barcode"
          hint="Point the camera at the barcode on a printed receipt to open it."
          onClose={() => setShowReceiptScanner(false)}
          onDetect={async (code) => {
            setShowReceiptScanner(false);
            await openReceipt(code);
          }}
        />
      )}

      {receiptOpen && receiptData && (
        <ReceiptModal receipt={receiptData} onClose={() => setReceiptOpen(false)} />
      )}
    </Shell>
  );
}



