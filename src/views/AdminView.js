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

const blankProduct = {
  name: '',
  category: 'shoes',
  sku: '',
  size: '',
  sizes: [],
  openingStockBySize: {},
  barcode: '',
  imageUrl: '',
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
  const [editingProductId, setEditingProductId] = useState(null);
  const [productScanStatus, setProductScanStatus] = useState('');
  const [productScanError, setProductScanError] = useState(false);
  const barcodeInputRef = useRef(null);
  const [customSize, setCustomSize] = useState('');
  const [category, setCategory] = useState(blankCategory);
  const [customer, setCustomer] = useState(blankCustomer);
  const [editingCustomerId, setEditingCustomerId] = useState(null);
  const [staff, setStaff] = useState(blankUser);
  const [editingUserId, setEditingUserId] = useState(null);
  const [branch, setBranch] = useState(blankBranch);
  const [stockAdjustment, setStockAdjustment] = useState(blankStock);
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
  const [search, setSearch] = useState('');
  const [productSearchInput, setProductSearchInput] = useState('');
  const [productSearch, setProductSearch] = useState('');
  const [orderQuery, setOrderQuery] = useState('');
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
  const [insightDetail, setInsightDetail] = useState(null);
  const [insightDetailLoading, setInsightDetailLoading] = useState(false);
  const [insightDetailError, setInsightDetailError] = useState('');
  const insightRequestRef = useRef(0);

  useEffect(() => {
    insightRequestRef.current += 1;
    setSearch('');
    setProductSearchInput('');
    setProductSearch('');
    setOrderQuery('');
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
    setProduct({
      ...blankProduct,
      sku: item.sku || '',
      name: item.name || '',
      category: item.category || 'other',
      size: item.size || '',
      barcode: item.barcode || '',
      price: item.price == null ? '' : String(item.price),
      cost: item.cost == null ? '' : String(item.cost),
      imageUrl: item.image_url ?? item.imageUrl ?? '',
      sizes: []
    });
    setCustomSize('');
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
        fillProductForm(found, 'edit', `Found ${displayProductName(found.name, found.size)} (${found.sku}). The form is now in edit mode.`);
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

  const q = search.trim().toLowerCase();
  const match = (...values) => !q || values.some((value) => String(value ?? '').toLowerCase().includes(q));
  const productQuery = productSearch.trim().toLowerCase();
  const filteredProducts = admin.products.filter((row) => (
    !productQuery || [row.name, row.sku, row.barcode, row.category, row.size, resolveCategoryLabel(row.category)]
      .some((value) => String(value ?? '').toLowerCase().includes(productQuery))
  ));
  const filteredCategories = categories.filter((row) => match(row.name, row.sizeLabel, ...(row.sizes || [])));
  const filteredStock = admin.stock.filter((row) => (
    (!stockBranchId || String(row.branch_id) === stockBranchId) &&
    match(row.branch_name, row.sku, row.product_name, row.size)
  ));
  // DataTable needs a stable id per row; stock is keyed by branch + product.
  const stockRows = filteredStock.map((row) => ({ ...row, id: `${row.branch_id}:${row.product_id}` }));
  const filteredCustomers = admin.customers.filter((row) => match(row.name, row.phone, row.email, row.tags));
  const filteredSales = admin.sales.filter((row) => match(row.receipt_no, row.branch_name, row.cashier_name, row.payment_method, row.transaction_ref));
  const filteredUsers = admin.users.filter((row) => match(row.name, row.username, row.role, admin.branches.find((b) => b.id === row.branch_id)?.name));
  const filteredBranches = admin.branches.filter((row) => match(row.name, row.code));
  const filteredOutbox = admin.outbox.filter((row) => match(row.event_type, row.status, row.payload));
  const filteredAudit = admin.audit.filter((row) => match(row.action, row.entity, row.actor_name, row.details));
  const orderQ = orderQuery.trim().toLowerCase();
  const filteredOnlineOrders = admin.onlineOrders.filter((row) => {
    const statusMatches = orderStatusFilter === 'all'
      || (orderStatusFilter === 'needs_action' ? row.needsAction : row.status === orderStatusFilter);
    if (!statusMatches) return false;
    if (!orderQ) return true;
    return [row.reference, row.customer_name, row.customer_phone, row.customer_email, row.receipt_no, row.delivery_option]
      .some((value) => String(value ?? '').toLowerCase().includes(orderQ));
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

  const toggleSize = (size) => {
    setProduct((current) => {
      const sizes = current.sizes.includes(size)
        ? current.sizes.filter((value) => value !== size)
        : [...current.sizes, size];
      const openingStockBySize = { ...current.openingStockBySize };
      if (!current.sizes.includes(size) && openingStockBySize[size] === undefined) {
        openingStockBySize[size] = '0';
      }
      return { ...current, sizes, openingStockBySize };
    });
  };

  const addCustomSize = () => {
    const size = customSize.trim();
    if (!size) return;
    setProduct((current) => {
      if (current.sizes.includes(size)) return current;
      return {
        ...current,
        sizes: [...current.sizes, size],
        openingStockBySize: {
          ...current.openingStockBySize,
          [size]: current.openingStockBySize[size] ?? '0'
        }
      };
    });
    setCustomSize('');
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

  const stockLabel = (row) => `${displayProductName(row.product_name, row.size)} at ${row.branch_name}`;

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
          {admin.tab !== 'Products' && (
            <div className="page-search">
              <Input
                value={search}
                onChange={(event) => setSearch(event.target.value)}
                placeholder={`Search ${admin.tab.toLowerCase()}...`}
                aria-label={`Search ${admin.tab}`}
              />
            </div>
          )}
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
                { key: 'name', label: 'Item', render: (row) => displayProductName(row.name, row.size) },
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
          <Card
            title={editingProductId ? 'Edit product' : 'Add product'}
            subtitle={editingProductId
              ? 'Prefilled from a scan. Change any detail and save; the item code stays the same here.'
              : 'Scan the manufacturer barcode on the box to fill the form, or type the details below.'}
            actions={editingProductId ? (
              <Button variant="ghost" onClick={() => {
                setEditingProductId(null);
                setProduct(blankProduct);
                setProductScanStatus('');
                setProductScanError(false);
              }}>
                <Icon name="plus" size={16} /> New product
              </Button>
            ) : null}
          >
            <form className="form-grid" onSubmit={async (event) => {
              event.preventDefault();
              const payload = {
                name: product.name,
                category: product.category,
                price: product.price,
                cost: product.cost,
                imageUrl: product.imageUrl
              };
              if (product.sizes.length > 0) {
                payload.baseSku = product.sku;
                payload.sizes = product.sizes;
                payload.openingStockBySize = product.openingStockBySize;
              } else {
                payload.sku = product.sku;
                payload.size = product.size;
                payload.barcode = product.barcode;
                payload.openingStock = product.openingStock;
              }
              const saved = editingProductId
                ? await admin.updateProduct({
                  id: editingProductId,
                  name: product.name,
                  category: product.category,
                  size: product.size,
                  barcode: product.barcode,
                  imageUrl: product.imageUrl,
                  price: product.price,
                  cost: product.cost,
                  active: true
                })
                : await admin.createProduct(payload);
              if (saved) {
                setProduct(blankProduct);
                setEditingProductId(null);
                setCustomSize('');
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
                <Select value={product.category} onChange={(event) => setProduct((current) => ({
                  ...current,
                  category: event.target.value,
                  sizes: [],
                  size: '',
                  openingStockBySize: {}
                }))}>
                  {categories.map((item) => (
                    <option key={item.id} value={item.id}>{item.name}</option>
                  ))}
                </Select>
              </Field>
              <Field label="Product name"><Input value={product.name} onChange={(event) => setProduct({ ...product, name: event.target.value })} required /></Field>
              <Field label={product.sizes.length > 0 ? 'Style code' : 'Item code'} hint={editingProductId ? 'Kept unchanged when editing a scanned item' : product.sizes.length > 0 ? 'Each size becomes CODE-SIZE' : 'Unique code used at the till'}>
                <Input
                  value={product.sku}
                  disabled={Boolean(editingProductId)}
                  onChange={(event) => setProduct({ ...product, sku: event.target.value })}
                  required
                />
              </Field>
              <Field
                label="Barcode (optional)"
                hint={product.sizes.length > 0
                  ? 'Multi-size styles: assign a barcode per size in the table below.'
                  : 'Manufacturer barcode (EAN/UPC). Scan it or type it.'}
              >
                <div className="row">
                  <Input
                    ref={barcodeInputRef}
                    value={product.barcode}
                    disabled={product.sizes.length > 0}
                    onChange={(event) => setProduct((current) => ({ ...current, barcode: event.target.value }))}
                    placeholder="e.g. 6001234567890"
                  />
                  <Button
                    type="button"
                    variant="secondary"
                    disabled={product.sizes.length > 0 || !product.barcode.trim()}
                    onClick={() => applyProductScan(product.barcode)}
                    title="Look up this code and fill the form"
                  >
                    <Icon name="refresh" size={15} /> Fill
                  </Button>
                  <Button
                    type="button"
                    variant="secondary"
                    disabled={product.sizes.length > 0}
                    onClick={() => setScanTarget({
                      title: 'Scan barcode',
                      hint: 'Scan the manufacturer barcode on the box. Existing items open in edit mode; a new barcode fills the barcode field.',
                      apply: applyProductScan
                    })}
                  >
                    <Icon name="scan" size={15} /> Scan
                  </Button>
                </div>
              </Field>
              <Field label="Product photo" hint="Optional. Storage is inline unless an S3 bucket is configured.">
                <ImagePicker
                  value={product.imageUrl}
                  onChange={(imageUrl) => setProduct((current) => ({ ...current, imageUrl }))}
                  onError={setImageError}
                />
              </Field>
              {imageError && <div className="alert alert-error" role="alert">{imageError}</div>}
              <Field label="Price (GH₵)"><Input type="number" min="0" step="0.01" value={product.price} onChange={(event) => setProduct({ ...product, price: event.target.value })} required /></Field>
              <Field label="Cost (GH₵)"><Input type="number" min="0" step="0.01" value={product.cost} onChange={(event) => setProduct({ ...product, cost: event.target.value })} /></Field>
              {selectedCategory.sizes.length > 0 && !editingProductId ? (
                <Field label={selectedCategory.sizeLabel} hint="Choose the sizes you stock. Set the opening quantity for each size below.">
                  <div className="stack">
                    <div className="size-picker">
                      {selectedCategory.sizes.map((size) => (
                        <button
                          key={size}
                          type="button"
                          className={product.sizes.includes(size) ? 'size-chip active' : 'size-chip'}
                          onClick={() => toggleSize(size)}
                        >
                          {size}
                        </button>
                      ))}
                    </div>
                    <div className="row">
                      <Input value={customSize} onChange={(event) => setCustomSize(event.target.value)} placeholder="Custom size" />
                      <Button type="button" variant="secondary" onClick={addCustomSize}>Add size</Button>
                    </div>
                    {product.sizes.length > 0 && <small className="muted">Selected: {product.sizes.join(', ')}</small>}
                  </div>
                </Field>
              ) : (
                <Field label="Size (optional)" hint="Leave blank for items with no size">
                  <Input value={product.size} onChange={(event) => setProduct({ ...product, size: event.target.value })} placeholder="e.g. Free size" />
                </Field>
              )}

              {!editingProductId && (
                product.sizes.length > 0 ? (
                  <div className="field">
                    <span className="field-label">Opening stock by size</span>
                    <div className="opening-stock-size-grid">
                      {product.sizes.map((size) => (
                        <label className="opening-stock-size-row" key={size}>
                          <span>{size}</span>
                          <Input
                            type="number"
                            min="0"
                            step="1"
                            value={product.openingStockBySize[size] ?? '0'}
                            onChange={(event) => setProduct((current) => ({
                              ...current,
                              openingStockBySize: {
                                ...current.openingStockBySize,
                                [size]: event.target.value
                              }
                            }))}
                            aria-label={`Opening stock for ${selectedCategory.sizeLabel} ${size}`}
                          />
                        </label>
                      ))}
                    </div>
                    <span className="field-hint">Enter whole units for each size. Opening stock is added to every active branch.</span>
                  </div>
                ) : (
                  <Field label="Opening stock" hint="For single-size or no-size items. Added to every active branch.">
                    <Input
                      type="number"
                      min="0"
                      step="1"
                      value={product.openingStock}
                      onChange={(event) => setProduct({ ...product, openingStock: event.target.value })}
                    />
                  </Field>
                )
              )}

              <div className="row">
                <Button type="submit">{editingProductId ? 'Save changes' : 'Save product'}</Button>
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
              rows={filteredCategories}
              empty={q ? 'No categories match your search.' : 'No categories yet.'}
            />
          </Card>
          <Card
            title="Products"
            subtitle="Use Edit to change a product right in the table. Codes stay fixed to protect sales history. Label prints a barcode shelf tag from the box."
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
                placeholder="Search by name, code, or size"
                aria-label="Search products"
              />
              <Button type="submit" variant="secondary">Search</Button>
            </form>
            <DataTable
              sortable
              onSaveEdit={(row, draft) => admin.updateProduct({
                id: row.id,
                name: draft.name,
                category: draft.category,
                size: draft.size,
                barcode: draft.barcode,
                imageUrl: draft.image_url,
                price: draft.price,
                cost: draft.cost,
                active: row.active
              })}
              columns={[
                { key: 'sku', label: 'Code', render: (row) => row.sku },
                { key: 'image_url', label: 'Photo', editable: true,
                  editValue: (row) => row.image_url || '',
                  editRender: (value, onChange) => (
                    <ImagePicker compact value={value || ''} onChange={onChange} onError={setImageError} />
                  ),
                  render: (row) => row.image_url
                    ? <img className="table-thumb" src={row.image_url} alt="" loading="lazy" />
                    : <span className="muted">-</span> },
                { key: 'name', label: 'Name', editable: true, render: (row) => row.name },
                { key: 'size', label: 'Size', editable: true, editValue: (row) => row.size || '', render: (row) => row.size || '-' },
                { key: 'barcode', label: 'Barcode', editable: true,
                  editValue: (row) => row.barcode || '',
                  editRender: (value, onChange) => (
                    <div className="row">
                      <Input value={value ?? ''} onChange={(event) => onChange(event.target.value)} aria-label="Edit barcode" placeholder="Scan or type" />
                      <Button variant="secondary" onClick={() => setScanTarget({ title: 'Scan barcode', apply: (code) => onChange(code) })}>Scan</Button>
                    </div>
                  ),
                  render: (row) => row.barcode || '-' },
                { key: 'category', label: 'Category', editable: true,
                  editValue: (row) => row.category || 'other',
                  editRender: (value, onChange) => (
                    <Select value={value} onChange={(event) => onChange(event.target.value)} aria-label="Edit category">
                      {categories.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
                    </Select>
                  ),
                  render: (row) => resolveCategoryLabel(row.category) },
                { key: 'price', label: 'Price', editable: true, editType: 'number', editValue: (row) => String(row.price ?? ''), render: (row) => money(row.price) },
                { key: 'cost', label: 'Cost', editable: true, editType: 'number', editValue: (row) => String(row.cost ?? ''), render: (row) => row.cost != null ? money(row.cost) : '-' },
                { key: 'status', label: 'Status', render: (row) => row.active ? <Badge tone="success">Active</Badge> : <Badge>Inactive</Badge> },
                { key: 'action', label: '', render: (row, helpers) => inlineActions(row, helpers, (
                  <>
                    <Button variant="ghost" onClick={() => setLabelProduct(row)}>Label</Button>
                    <Button variant="ghost" onClick={() => {
                      if (row.active && !window.confirm(`Deactivate ${displayProductName(row.name, row.size)}?`)) return;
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
          <Card title="Adjust stock" subtitle="Positive for a delivery or stock count; negative for a write-off.">
            <form className="form-grid" onSubmit={(event) => {
              event.preventDefault();
              create(admin.adjustStock, stockAdjustment, () => setStockAdjustment(blankStock));
            }}>
              <Field label="Branch">
                <Select value={stockAdjustment.branchId} onChange={(event) => setStockAdjustment({ ...stockAdjustment, branchId: event.target.value })} required>
                  <option value="">Select branch</option>
                  {admin.branches.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
                </Select>
              </Field>
              <Field label="Item">
                <Select value={stockAdjustment.sku} onChange={(event) => setStockAdjustment({ ...stockAdjustment, sku: event.target.value })} required>
                  <option value="">Select item</option>
                  {admin.products.map((item) => <option key={item.id} value={item.sku}>{displayProductName(item.name, item.size)} ({item.sku})</option>)}
                </Select>
              </Field>
              <Field label="Change" hint="For example 12 or -3">
                <Input type="number" step="any" value={stockAdjustment.delta} onChange={(event) => setStockAdjustment({ ...stockAdjustment, delta: event.target.value })} required />
              </Field>
              <Button type="submit">Adjust stock</Button>
            </form>
          </Card>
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
                { key: 'name', label: 'Item', render: (row) => displayProductName(row.product_name, row.size) },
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
              empty={q || stockBranchId ? 'No stock records match your filters.' : 'No stock records yet.'}
            />
          </Card>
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
              empty={q ? 'No customers match your search.' : 'No customers yet.'}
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
            empty={q ? 'No sales match your search.' : 'No sales recorded.'}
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
                <Input
                  value={orderQuery}
                  onChange={(event) => setOrderQuery(event.target.value)}
                  placeholder="Search reference, name or phone"
                  aria-label="Search online orders"
                  style={{ minWidth: 200 }}
                />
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
              empty={admin.onlineOrders.length ? 'No orders match this search or filter.' : 'No online orders yet.'}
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
              empty={q ? 'No staff match your search.' : 'No staff yet.'}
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
              empty={q ? 'No branches match your search.' : 'No branches yet.'}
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
              empty={q ? 'No events match your search.' : 'No events yet.'}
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
              empty={q ? 'No audit entries match your search.' : 'No activity yet.'}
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
                hint="Set a flat fee for fixed delivery zones, or choose Quote after confirmation when the fee will be communicated before dispatch. Pickup can stay at GHS 0."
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
                        <option value="quote">Quote after confirmation</option>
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
                  <small className="muted">Quote after confirmation means the customer pays for items now, and Sneakwise confirms the delivery fee before dispatch.</small>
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
              <Field label="Storefront poster" hint="Optional hero image shown at the top of the public shop. Leave blank to use the default poster.">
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
                Paystack keys are not set. Add <code>PAYSTACK_SECRET_KEY</code> to the server environment,
                then redeploy. Online checkout stays disabled until a key is present.
              </div>
            )}
            <p className="muted">
              Add this webhook URL in your Paystack dashboard:
              <br />
              <code>{'<your-domain>'}/api/shop/paystack/webhook</code>
            </p>
            <p className="muted">
              Optional: set <code>APP_URL</code> so the Paystack return page always points at the public domain.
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
              <div><span>Delivery fee</span><strong>{orderDetail.deliveryFeeStatus === 'quoted' ? 'To be confirmed' : (Number(orderDetail.deliveryFee) > 0 ? money(orderDetail.deliveryFee) : 'Free')}</strong></div>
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
            <strong>{displayProductName(labelProduct.name, labelProduct.size)}</strong>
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
                  <strong>{displayProductName(row.name, row.size)}</strong>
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



