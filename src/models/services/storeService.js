import { AppError } from '../errors';
import { addAudit, listStockTotals } from '../repositories/activity';
import { listBranches } from '../repositories/branches';
import { listCategories } from '../repositories/categories';
import { listPublicProducts } from '../repositories/products';
import { getSetting, setSetting } from '../repositories/settings';
import { paystackConfigured, paystackMode } from './paystackService';
import { ownerNotificationConfig, termiiConfigured } from './termiiService';
import { getOwnerNotificationStatus } from './ownerNotificationService';
import { categoryLabel } from '../productOptions';
import { required } from '../validation';

const DEFAULT_COMPANY = 'Sneakwise';

// Delivery choices are stored with their fee so the checkout total is
// server-authoritative. Fees default to zero; the owner sets real amounts in
// Admin → Shop settings.
const DEFAULT_DELIVERY_OPTIONS = [
  { label: 'Pickup at Sneakwise', fee: 0, mode: 'flat' },
  { label: 'Delivery in Accra', fee: 0, mode: 'quote' },
  { label: 'Delivery outside Accra', fee: 0, mode: 'quote' }
]

const SIZE_GUIDE = {
  title: 'Sneaker size guide',
  note: 'Sizes are approximate. If you are between sizes, choose the larger one or ask Sneakwise for help.',
  columns: ['EU', 'UK', 'US', 'Foot length'],
  rows: [
    ['36', '3.5', '4', '23 cm'],
    ['37', '4', '4.5', '23.5 cm'],
    ['38', '5', '5.5', '24 cm'],
    ['39', '6', '6.5', '24.5 cm'],
    ['40', '6.5', '7.5', '25 cm'],
    ['41', '7.5', '8.5', '26 cm'],
    ['42', '8.5', '9.5', '27 cm'],
    ['43', '9.5', '10.5', '27.5 cm'],
    ['44', '10', '11', '28 cm'],
    ['45', '10.5', '11.5', '28.5 cm'],
    ['46', '11', '12', '29 cm'],
    ['47', '11.5', '12.5', '29.5 cm']
  ]
};

// The public shop is a sneaker boutique. Legacy non-footwear seeds are removed
// from the admin catalogue; staff-only extras still never reach shoppers.
const FOOTWEAR_IDS = new Set(['shoes', 'slides', 'sneakers', 'trainers', 'sandals']);
const FOOTWEAR_LABEL = /sneaker|shoe|slide|sandal|trainer|footwear|kicks/i;
const STAFF_ONLY_IDS = new Set(['other']);

function isFootwearCategory(category) {
  if (STAFF_ONLY_IDS.has(category.id)) return false;
  return FOOTWEAR_IDS.has(category.id) || FOOTWEAR_LABEL.test(String(category.name || ''));
}

function clampFee(value) {
  const number = Number(String(value ?? '').replace(/[^0-9.-]/g, ''));
  if (!Number.isFinite(number) || number < 0) return 0;
  return Math.min(Math.round(number * 100) / 100, 100000);
}

function cleanLabel(value, max = 80) {
  return String(value ?? '').replace(/\s+/g, ' ').trim().slice(0, max);
}

function normalizeDeliveryMode(value, fee) {
  const mode = cleanLabel(String(value || '')).toLowerCase();
  if (mode === 'quote' || mode === 'to_confirm' || mode === 'confirm') return 'quote';
  if (mode === 'flat') return 'flat';
  return Number(fee) > 0 ? 'flat' : 'flat';
}

function deliveryOptionFrom(value) {
  if (value && typeof value === 'object' && !Array.isArray(value)) {
    const fee = clampFee(value.fee);
    const mode = normalizeDeliveryMode(value.mode, fee);
    return { label: cleanLabel(value.label), fee: mode === 'quote' ? 0 : fee, mode };
  }
  const text = String(value ?? '').trim();
  if (!text) return null;
  const parts = text.split('|').map((part) => part.trim());
  const label = cleanLabel(parts[0]);
  if (!label) return null;
  if (parts.length === 1) return { label, fee: 0, mode: 'flat' };
  const second = String(parts[1] || '').toLowerCase();
  const third = String(parts[2] || '').toLowerCase();
  if (second === 'quote' || second === 'to be confirmed' || second === 'confirm') {
    return { label, fee: 0, mode: 'quote' };
  }
  const fee = clampFee(parts[1]);
  const mode = (third === 'quote' || third === 'to be confirmed' || third === 'confirm')
    ? 'quote'
    : (third === 'flat' ? 'flat' : (Number(fee) > 0 ? 'flat' : (third ? 'flat' : 'flat')));
  return { label, fee: mode === 'quote' ? 0 : fee, mode };
}

function parseDeliveryOptions(raw, fallback = DEFAULT_DELIVERY_OPTIONS) {
  if (raw === undefined || raw === null) return fallback;
  let values = raw;
  if (typeof raw === 'string') {
    try {
      values = JSON.parse(raw);
    } catch {
      values = raw.split('\n');
    }
  }
  if (!Array.isArray(values)) values = [values];
  const seen = new Set();
  const options = [];
  for (const entry of values) {
    const option = deliveryOptionFrom(entry);
    if (!option || !option.label) continue;
    const key = option.label.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    options.push(option);
    if (options.length >= 12) break;
  }
  return options.length ? options : fallback;
}

// WhatsApp deep links need digits only. Ghana local numbers and the 00
// international prefix are normalised to the 233 country code.
export function normalizeWhatsappNumber(raw) {
  const value = String(raw ?? '').trim();
  if (!value) return '';
  const digits = value.replace(/\D/g, '').replace(/^00/, '');
  if (digits.length < 8 || digits.length > 15) {
    throw new AppError('Enter a valid WhatsApp number with country code.');
  }
  if (digits.startsWith('233') && digits.length === 12) return digits;
  if (digits.startsWith('0') && digits.length === 10) return `233${digits.slice(1)}`;
  if (digits.length === 9) return `233${digits}`;
  return digits;
}

function safeNumber(raw) {
  try {
    return normalizeWhatsappNumber(raw);
  } catch {
    return '';
  }
}

function activeBranches(branches) {
  return branches.filter((branch) => Number(branch.active) === 1);
}

function resolveFulfilmentBranch(branches, configuredId) {
  const active = activeBranches(branches);
  if (!active.length) return null;
  const id = Number(configuredId);
  if (Number.isInteger(id) && id > 0) {
    const configured = active.find((branch) => Number(branch.id) === id);
    if (configured) return configured;
  }
  return active[0];
}

export async function getShopSettings() {
  const [company, number, posterRaw, deliveryRaw, enabledRaw, branchRaw, branches] = await Promise.all([
    getSetting('company_name'),
    getSetting('whatsapp_number'),
    getSetting('poster_image_url'),
    getSetting('store_delivery_options'),
    getSetting('online_payments_enabled'),
    getSetting('online_fulfilment_branch_id'),
    listBranches()
  ]);

  const configured = paystackConfigured();
  const onlinePaymentsEnabled = configured && String(enabledRaw ?? '1') !== '0';
  const fulfilmentBranch = resolveFulfilmentBranch(branches, branchRaw);

  return {
    companyName: String(company || '').trim() || DEFAULT_COMPANY,
    whatsappNumber: safeNumber(number || process.env.STORE_WHATSAPP_NUMBER || ''),
    posterImageUrl: posterRaw ?? null,
    deliveryOptions: parseDeliveryOptions(deliveryRaw, DEFAULT_DELIVERY_OPTIONS),
    onlinePaymentsEnabled,
    paymentsConfigured: configured,
    paymentsMode: paystackMode(),
    fulfilmentBranchId: fulfilmentBranch ? Number(fulfilmentBranch.id) : null,
    fulfilmentBranchName: fulfilmentBranch?.name ?? null,
    sizeGuide: SIZE_GUIDE,
    notifications: {
      ...getOwnerNotificationStatus(),
      ownerNumberConfigured: Boolean(ownerNotificationConfig().destination),
      ownerEmail: process.env.OWNER_NOTIFY_EMAIL || '',
      enabled: String(process.env.OWNER_NOTIFICATIONS_ENABLED ?? '1') !== '0'
    }
  };
}

export async function updateShopSettings(user, input = {}) {
  const current = await getShopSettings();
  const companyName = input.companyName === undefined
    ? current.companyName
    : required(input.companyName, 'Company name').slice(0, 80);
  const whatsappNumber = input.whatsappNumber === undefined
    ? current.whatsappNumber
    : normalizeWhatsappNumber(input.whatsappNumber);
  const posterImageUrl = input.posterImageUrl === undefined
    ? current.posterImageUrl
    : String(input.posterImageUrl ?? '').trim() || null;
  const deliveryOptions = input.deliveryOptions === undefined
    ? current.deliveryOptions
    : parseDeliveryOptions(input.deliveryOptions, DEFAULT_DELIVERY_OPTIONS);

  const desiredBranchId = input.fulfilmentBranchId === undefined
    ? current.fulfilmentBranchId
    : Number(input.fulfilmentBranchId) || null;
  if (desiredBranchId) {
    const branches = activeBranches(await listBranches());
    if (!branches.some((branch) => Number(branch.id) === desiredBranchId)) {
      throw new AppError('Choose an active branch for online order fulfilment.');
    }
  }

  const onlinePaymentsEnabled = input.onlinePaymentsEnabled === undefined
    ? current.onlinePaymentsEnabled
    : Boolean(input.onlinePaymentsEnabled);

  await Promise.all([
    setSetting('company_name', companyName),
    setSetting('whatsapp_number', whatsappNumber),
    setSetting('poster_image_url', posterImageUrl),
    setSetting('store_delivery_options', JSON.stringify(deliveryOptions)),
    setSetting('online_payments_enabled', onlinePaymentsEnabled ? '1' : '0'),
    setSetting('online_fulfilment_branch_id', desiredBranchId ? String(desiredBranchId) : '')
  ]);
  await addAudit(
    user.id,
    'update_shop_settings',
    'settings',
    0,
    {
      companyName,
      whatsappConfigured: Boolean(whatsappNumber),
      deliveryOptions: deliveryOptions.length,
      onlinePaymentsEnabled,
      fulfilmentBranchId: desiredBranchId
    }
  );
  return getShopSettings();
}

// Public product detail: still only the safe catalogue projection, plus
// same-style variants and a small "you may also like" set of sneakers.
export async function getShopProduct(productId) {
  const catalog = await getShopCatalog();
  const id = Number(productId);
  if (!Number.isInteger(id) || id <= 0) return null;

  const product = catalog.products.find((row) => row.id === id);
  if (!product) return null;

  // Group sizes the same way the storefront cards do: one style per name +
  // category, ignoring case and spacing differences in the product name.
  const normalizeName = (value) => String(value || '').trim().toLowerCase().replace(/\s+/g, ' ');
  const styleKey = (row) => `${String(row.category ?? '')}::${normalizeName(row.brand)}::${normalizeName(row.name)}::${normalizeName(row.colorway)}`;
  const modelKey = (row) => `${String(row.category ?? '')}::${normalizeName(row.brand)}::${normalizeName(row.name)}`;
  const productStyle = styleKey(product);

  const variants = catalog.products
    .filter((row) => styleKey(row) === productStyle)
    .sort((a, b) => String(a.size || '').localeCompare(String(b.size || ''), undefined, { numeric: true }));

  // Keep an in-stock size as the colourway's representative row so a colourway
  // swatch never lands a shopper on a sold-out size while another size of the
  // same colourway is available.
  const colorways = catalog.products
    .filter((row) => modelKey(row) === modelKey(product))
    .filter((row) => row.colorway && normalizeName(row.colorway) !== normalizeName(product.colorway))
    .sort((left, right) => Number(right.available) - Number(left.available) || String(left.size || '').localeCompare(String(right.size || ''), undefined, { numeric: true }))
    .reduce((rows, row) => {
      if (!rows.some((entry) => normalizeName(entry.colorway) === normalizeName(row.colorway))) {
        rows.push(row);
      }
      return rows;
    }, []);

  const priceBand = Math.floor(product.price / 100);
  const seenStyles = new Set();
  const recommendations = catalog.products
    .filter((row) => modelKey(row) !== modelKey(product))
    .map((row) => ({
      product: row,
      score: (row.category === product.category ? 4 : 0)
        + (Math.floor(row.price / 100) === priceBand ? 2 : 0)
        + (row.available ? 1 : 0)
    }))
    .sort((a, b) => (
      b.score - a.score
      || Math.abs(a.product.price - product.price) - Math.abs(b.product.price - product.price)
      || String(a.product.name).localeCompare(String(b.product.name))
      || a.product.id - b.product.id
    ))
    .filter((entry) => {
      const key = styleKey(entry.product);
      if (seenStyles.has(key)) return false;
      seenStyles.add(key);
      return true;
    })
    .slice(0, 4)
    .map((entry) => entry.product);

  return {
    product,
    variants,
    colorways,
    recommendations,
    companyName: catalog.companyName,
    whatsappNumber: catalog.whatsappNumber,
    sizeGuide: catalog.sizeGuide,
    deliveryOptions: catalog.deliveryOptions,
    paymentsEnabled: catalog.paymentsEnabled
  };
}

export async function getShopCatalog() {
  const settings = await getShopSettings();
  const [categories, products, stock] = await Promise.all([
    listCategories(),
    listPublicProducts(),
    listStockTotals(settings.fulfilmentBranchId)
  ]);

  const allCategories = new Map(categories.map((category) => [category.id, category]));
  const activeCategories = categories.filter(
    (category) => Number(category.active) === 1 && isFootwearCategory(category)
  );
  const categoryMap = new Map(activeCategories.map((category) => [category.id, category]));
  const unitsByProduct = new Map(stock.map((row) => [row.productId, row.units]));

  return {
    companyName: settings.companyName,
    whatsappNumber: settings.whatsappNumber,
    posterImageUrl: settings.posterImageUrl,
    deliveryOptions: settings.deliveryOptions,
    paymentsEnabled: settings.onlinePaymentsEnabled,
    sizeGuide: settings.sizeGuide,
    categories: activeCategories.map((category) => ({
      id: category.id,
      name: category.name,
      sizeLabel: category.sizeLabel,
      sizes: category.sizes
    })),
    // Products in disabled categories are hidden too, so the public grid never
    // shows an item that has no category chip or correct size label.
    products: products.flatMap((product) => {
      const configured = allCategories.get(product.category);
      if (configured && Number(configured.active) !== 1) return [];
      const category = categoryMap.get(product.category);
      // Unknown or non-footwear categories are POS-only; only sneaker pairs
      // and slides are published to shoppers.
      if (!category) return [];
      const units = unitsByProduct.get(Number(product.id)) ?? 0;
      return [{
        id: Number(product.id),
        sku: product.sku,
        name: product.name,
        brand: product.brand || null,
        colorway: product.colorway || null,
        createdAt: product.created_at || null,
        category: product.category,
        categoryLabel: category?.name || categoryLabel(product.category),
        size: product.size || null,
        sizeLabel: category?.sizeLabel || 'Size',
        imageUrl: product.image_url || null,
        imageUrls: (() => {
          try {
            const images = JSON.parse(product.image_urls || '[]');
            return Array.isArray(images) && images.length ? images : product.image_url ? [product.image_url] : [];
          } catch { return product.image_url ? [product.image_url] : []; }
        })(),
        imagePositions: (() => {
          const count = (() => {
            try { const rows = JSON.parse(product.image_urls || '[]'); return Array.isArray(rows) && rows.length ? rows.length : product.image_url ? 1 : 0; }
            catch { return product.image_url ? 1 : 0; }
          })();
          try {
            const positions = JSON.parse(product.image_positions || '[]');
            return Array.from({ length: count }, (_, index) => {
              const x = Number(positions?.[index]?.x);
              const y = Number(positions?.[index]?.y);
              return {
                x: Number.isFinite(x) ? Math.max(0, Math.min(100, x)) : 50,
                y: Number.isFinite(y) ? Math.max(0, Math.min(100, y)) : 50
              };
            });
          } catch { return Array.from({ length: count }, () => ({ x: 50, y: 50 })); }
        })(),
        price: Number(product.price) || 0,
        featured: Boolean(product.featured),
        units,
        available: units > 0
      }];
    })
  };
}
