import crypto from 'node:crypto';
import { AppError } from '../errors';
import { withTransaction } from '../database';
import { hashPassword } from '../security';
import { findBranchByCode, insertBranch, listBranches, updateBranch } from '../repositories/branches';
import { findCategoryById, insertCategory, updateCategory } from '../repositories/categories';
import { addAudit, adjustStock } from '../repositories/activity';
import { findCustomerByPhone, insertCustomer, setCustomerInactive, updateCustomer } from '../repositories/customers';
import { findProductByBarcode, findProductById, findProductBySku, findProductBySkuAny, findProductInColorway, findProductVariant, insertProduct, updateColorwayImages, updateColorwayName, updateProduct, updateStyleIdentity } from '../repositories/products';
import { findUserById, findUserByUsername, insertUser, updateUser } from '../repositories/users';
import { normalizeCategory, normalizeSize, sizeToken } from '../productOptions';
import {
  nonNegativeNumber,
  normalizeBarcode,
  normalizeCode,
  normalizeImageUrl,
  positiveNumber,
  requireOneOf,
  required
} from '../validation';

export async function createBranch(input) {
  const name = required(input.name, 'Branch name');
  const code = normalizeCode(input.code || name);
  if (await findBranchByCode(code)) {
    throw new AppError('That branch code is already used.');
  }
  return insertBranch(name, code);
}

export async function editBranch(input) {
  const id = Number(input.id);
  if (!Number.isInteger(id) || id <= 0) throw new AppError('Choose a branch.');
  const name = required(input.name, 'Branch name');
  const code = normalizeCode(input.code || name);
  const existing = await findBranchByCode(code);
  if (existing && Number(existing.id) !== id) {
    throw new AppError('That branch code is already used.');
  }
  await updateBranch({ id, name, code, active: input.active !== false && input.active !== 0 });
  return { id };
}

function normalizeCategorySizes(input) {
  return Array.isArray(input.sizes)
    ? [...new Set(input.sizes.map((value) => String(value).trim()).filter(Boolean))]
    : String(input.sizes || '')
        .split(',')
        .map((value) => value.trim())
        .filter(Boolean)
        .filter((value, index, list) => list.indexOf(value) === index);
}

export async function createCategory(input) {
  const name = required(input.name, 'Category name');
  const id = normalizeCategory(input.id || name);
  if (await findCategoryById(id)) {
    throw new AppError('That category already exists.');
  }
  const sizeLabel = String(input.sizeLabel || 'Size').trim() || 'Size';
  const sizes = normalizeCategorySizes(input);
  await insertCategory({ id, name, sizeLabel, sizes });
  return { id, name, sizeLabel, sizes };
}

export async function editCategory(input) {
  const id = normalizeCategory(input.id);
  const existing = await findCategoryById(id);
  if (!existing) throw new AppError('Choose a category.');
  const name = required(input.name, 'Category name');
  const sizeLabel = String(input.sizeLabel || 'Size').trim() || 'Size';
  const sizes = normalizeCategorySizes(input);
  const active = input.active !== false && input.active !== 0;
  await updateCategory({ id, name, sizeLabel, sizes, active });
  return { id };
}

function normalizeSizes(input) {
  const raw = Array.isArray(input.sizes) ? input.sizes : input.size ? [input.size] : [];
  const sizes = [];
  for (const value of raw) {
    const size = normalizeSize(value);
    if (size && !sizes.includes(size)) sizes.push(size);
  }
  return sizes;
}

function normalizeOpeningStockBySize(input, sizes) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    throw new AppError('Opening stock by size must be provided as quantities for each size.');
  }

  return new Map(sizes.map((size) => {
    const quantity = Number(input[size] ?? 0);
    if (!Number.isInteger(quantity) || quantity < 0) {
      throw new AppError(`Opening stock for size ${size} must be a non-negative whole number.`);
    }
    return [size, quantity];
  }));
}

function isDuplicateBarcode(error) {
  const message = String(error.message);
  return message.includes('products.barcode') || message.includes('idx_products_barcode');
}

function isDuplicateSku(error) {
  const message = String(error.message);
  return message.includes('products.sku') || message.includes('products_sku_key') || message.includes('idx_products_sku');
}

function normalizeImagePositions(values, imageCount) {
  const rows = Array.isArray(values) ? values : [];
  return Array.from({ length: imageCount }, (_, index) => {
    const row = rows[index] || {};
    const x = Number(row.x);
    const y = Number(row.y);
    return {
      x: Number.isFinite(x) ? Math.max(0, Math.min(100, Math.round(x))) : 50,
      y: Number.isFinite(y) ? Math.max(0, Math.min(100, Math.round(y))) : 50
    };
  });
}

async function assertBarcodeFree(barcode, excludeId = null, executor) {
  if (!barcode) return;
  const existing = await findProductByBarcode(barcode, executor);
  if (existing && Number(existing.id) !== Number(excludeId)) {
    throw new AppError(`That barcode is already used by ${existing.sku}.`, 'BARCODE_EXISTS');
  }
}

async function createVariant({ sku, name, brand = null, colorway = null, category, size, barcode = null, imageUrl = null, imageUrls = [], imagePositions = [], price, cost, featured = 0, openingStock, branches, userId = null, executor }) {
  if (await findProductBySku(sku, executor)) {
    throw new AppError(`That item code already exists: ${sku}.`);
  }
  await assertBarcodeFree(barcode, null, executor);
  let productId;
  try {
    productId = await insertProduct({ sku, name, brand, colorway, category, size, barcode, imageUrl, imageUrls, imagePositions, price, cost, featured }, executor);
  } catch (error) {
    if (isDuplicateBarcode(error)) {
      throw new AppError('That barcode is already used by another item.', 'BARCODE_EXISTS');
    }
    if (isDuplicateSku(error)) throw new AppError(`That item code already exists: ${sku}.`, 'SKU_EXISTS');
    throw error;
  }
  if (userId) {
    await addAudit(userId, 'product_variant_created', 'product', productId, {
      sku,
      name,
      brand,
      colorway,
      category,
      size,
      price
    }, executor);
  }
  if (openingStock > 0) {
    for (const branch of branches) {
      if (branch.active) {
        await adjustStock(branch.id, productId, openingStock, executor);
        if (userId) {
          await addAudit(userId, 'stock_opening_balance', 'stock', productId, {
            branchId: branch.id,
            sku,
            delta: openingStock,
            qty: openingStock,
            source: 'product_onboarding'
          }, executor);
        }
      }
    }
  }
  return productId;
}

export async function createProduct(input, userId = null) {
  const name = required(input.name, 'Product name');
  const brand = input.brand ? String(input.brand).trim().slice(0, 80) || null : null;
  const colorway = input.colorway ? String(input.colorway).trim().slice(0, 100) || null : null;
  const category = normalizeCategory(input.category);
  const price = positiveNumber(input.price, 'Price');
  const cost = nonNegativeNumber(input.cost, 'Cost');
  const openingStock = nonNegativeNumber(input.openingStock, 'Opening stock');
  const featured = input.featured === true || input.featured === 1;
  const sizes = normalizeSizes(input);
  const imageUrl = normalizeImageUrl(input.imageUrl ?? input.image_url);
  const imageUrls = (Array.isArray(input.imageUrls) ? input.imageUrls : imageUrl ? [imageUrl] : [])
    .slice(0, 8).map((value) => normalizeImageUrl(value)).filter(Boolean);
  const imagePositions = normalizeImagePositions(input.imagePositions, imageUrls.length);

  if (Array.isArray(input.colorways)) {
    const baseSku = normalizeCode(input.baseSku || input.sku || name);
    if (!input.colorways.length) throw new AppError('Add at least one colourway.');
    if (input.colorways.length > 12) throw new AppError('A style can have up to 12 colourways in one save.');
    if (input.colorways.some((entry) => !entry || typeof entry !== 'object' || Array.isArray(entry))) {
      throw new AppError('Each colourway must include its own variant details.');
    }
    const categoryDefinition = await findCategoryById(category);
    const activeBranches = await listBranches();
    const requestedBranchId = Number(input.openingStockBranchId) || null;
    const openingBranch = requestedBranchId
      ? activeBranches.find((branch) => Number(branch.id) === requestedBranchId && Number(branch.active) === 1)
      : null;
    if (requestedBranchId && !openingBranch) throw new AppError('Choose an active branch for opening stock.');

    const prepared = input.colorways.map((entry, index) => {
      const variantColorway = required(entry.colorway, `Colourway ${index + 1}`)
        .slice(0, 100);
      const sizes = normalizeSizes({ sizes: entry.sizes });
      if (sizes.length > 48) throw new AppError(`Colourway ${index + 1} can have up to 48 sizes.`);
      if (categoryDefinition?.sizes.length && !sizes.length && input.catalogOnly !== true) {
        throw new AppError(`Choose at least one ${categoryDefinition.sizeLabel.toLowerCase()} for ${variantColorway}.`);
      }
      const rows = sizes.length ? sizes : [null];
      const stockValues = normalizeOpeningStockBySize(entry.openingStockBySize || {}, rows.map((size) => size || '__standard'));
      const barcodeValues = entry.barcodesBySize && typeof entry.barcodesBySize === 'object' && !Array.isArray(entry.barcodesBySize)
        ? entry.barcodesBySize
        : {};
      if (Array.isArray(entry.imageUrls) && entry.imageUrls.length > 8) {
        throw new AppError(`Colourway ${index + 1} can have up to 8 photos.`);
      }
      const urls = (Array.isArray(entry.imageUrls) ? entry.imageUrls : [])
        .slice(0, 8).map((value) => normalizeImageUrl(value)).filter(Boolean);
      const positions = normalizeImagePositions(entry.imagePositions, urls.length);
      const colorToken = normalizeCode(variantColorway);
      return rows.map((size) => {
        const sizeKey = size || '__standard';
        const sizeTokenValue = size ? sizeToken(size) : 'STD';
        const sku = normalizeCode(`${baseSku}-${colorToken}-${sizeTokenValue}`);
        const openingStock = stockValues.get(sizeKey) ?? 0;
        if (openingStock > 0 && !openingBranch) {
          throw new AppError('Choose an opening stock branch before entering quantities.');
        }
        return {
          sku,
          name,
          brand,
          colorway: variantColorway,
          category,
          size,
          barcode: normalizeBarcode(barcodeValues[sizeKey]),
          imageUrl: urls[0] || null,
          imageUrls: urls,
          imagePositions: positions,
          price,
          cost,
          featured,
          openingStock,
          branches: openingStock > 0 ? [openingBranch] : []
        };
      });
    }).flat();

    const skuSet = new Set();
    const barcodeSet = new Set();
    for (const variant of prepared) {
      if (skuSet.has(variant.sku)) throw new AppError(`Two variants generate the same item code: ${variant.sku}.`);
      skuSet.add(variant.sku);
      if (variant.barcode) {
        if (barcodeSet.has(variant.barcode)) throw new AppError('A barcode is assigned to more than one size.');
        barcodeSet.add(variant.barcode);
      }
    }

    const result = await withTransaction(async (executor) => {
      const created = [];
      let skippedExisting = 0;
      for (const variant of prepared) {
        const sameVariant = await findProductVariant(variant, executor);
        const existingBySku = await findProductBySkuAny(variant.sku, executor);
        const existing = existingBySku || sameVariant;
        if (existing) {
          const same = String(existing.name || '').trim().toLowerCase() === variant.name.toLowerCase()
            && String(existing.brand || '').trim().toLowerCase() === String(variant.brand || '').trim().toLowerCase()
            && String(existing.colorway || '').trim().toLowerCase() === variant.colorway.toLowerCase()
            && String(existing.category || '') === variant.category
            && String(existing.size || '') === String(variant.size || '');
          if (!same) throw new AppError(`Item code ${variant.sku} belongs to a different product. Choose another style code.`);
          if (Number(existing.active) !== 1) throw new AppError(`${variant.sku} already exists but is inactive. Reactivate it from the product list first.`);
          skippedExisting += 1;
          continue;
        }
        created.push(await createVariant({ ...variant, userId, executor }));
      }
      if (!created.length) throw new AppError('All selected colour and size variants already exist. Add a new size or colourway, or open Details to edit the existing product.');
      for (const colorway of input.colorways) {
        const label = String(colorway.colorway || '').trim();
        const urls = (Array.isArray(colorway.imageUrls) ? colorway.imageUrls : []).slice(0, 8).map((value) => normalizeImageUrl(value)).filter(Boolean);
        await updateColorwayImages({
          name,
          brand,
          category,
          colorway: label,
          imageUrl: urls[0] || null,
          imageUrls: urls,
          imagePositions: normalizeImagePositions(colorway.imagePositions, urls.length)
        }, executor);
      }
      return { ids: created, skipped: skippedExisting };
    });
    return { ids: result.ids, count: result.ids.length, skipped: result.skipped };
  }

  const multiSize = Array.isArray(input.sizes);
  const openingStockBySize = multiSize && sizes.length > 0 && input.openingStockBySize != null
    ? normalizeOpeningStockBySize(input.openingStockBySize, sizes)
    : null;
  const hasOpeningStock = openingStockBySize
    ? [...openingStockBySize.values()].some((quantity) => quantity > 0)
    : openingStock > 0;
  const branches = hasOpeningStock ? await listBranches() : [];
  if (hasOpeningStock && !branches.some((branch) => Number(branch.active) === 1)) {
    throw new AppError('Activate at least one branch before entering opening stock.');
  }

  if (multiSize) {
    const baseSku = normalizeCode(input.baseSku || input.sku || name);
    const variants = sizes.length > 0 ? sizes : [null];
    const ids = await withTransaction(async (executor) => {
      const created = [];
      for (const size of variants) {
        const token = size ? sizeToken(size) : 'STD';
        const sku = variants.length === 1 && !size
          ? baseSku
          : normalizeCode(`${baseSku}-${token}`);
        const variantOpeningStock = openingStockBySize && size
          ? openingStockBySize.get(size) ?? 0
          : openingStock;
        created.push(await createVariant({
          sku,
          name,
          brand,
          colorway,
          category,
          size,
          imageUrl,
          imageUrls,
          imagePositions,
          price,
          cost,
          featured,
          openingStock: variantOpeningStock,
          branches,
          userId,
          executor
        }));
      }
      return created;
    });
    return { ids, count: ids.length };
  }

  const sku = normalizeCode(input.sku);
  const size = normalizeSize(input.size);
  const barcode = normalizeBarcode(input.barcode);
  const id = await withTransaction((executor) => createVariant({ sku, name, brand, colorway, category, size, barcode, imageUrl, imageUrls, imagePositions, price, cost, featured, openingStock, branches, userId, executor }));
  return { id, ids: [id], count: 1 };
}

export async function editProduct(input, userId = null) {
  const id = Number(input.id);
  if (!Number.isInteger(id) || id <= 0) throw new AppError('Choose a product.');
  const existing = await findProductById(id);
  if (!existing) throw new AppError('Choose a product.');
  const name = required(input.name, 'Product name');
  const brand = input.brand === undefined
    ? existing.brand ?? null
    : (String(input.brand || '').trim().slice(0, 80) || null);
  const cleanedColorway = input.colorway === undefined ? null : String(input.colorway || '').trim();
  if (input.colorway !== undefined && existing.colorway && !cleanedColorway) {
    throw new AppError('Colourway name is required.');
  }
  const colorway = input.colorway === undefined
    ? existing.colorway ?? null
    : (cleanedColorway.slice(0, 100) || null);
  const category = normalizeCategory(input.category);
  const size = normalizeSize(input.size);
  const price = positiveNumber(input.price, 'Price');
  const cost = nonNegativeNumber(input.cost, 'Cost');
  const active = input.active !== false && input.active !== 0;
  const featured = input.featured === true || input.featured === 1;
  // Omitted barcode keeps the current one (quick actions only toggle status).
  const barcode = input.barcode === undefined
    ? existing.barcode ?? null
    : normalizeBarcode(input.barcode);
  // Quick actions omit the image entirely; an explicit '' clears it.
  const imageUrl = input.imageUrl === undefined && input.image_url === undefined
    ? existing.image_url ?? null
    : normalizeImageUrl(input.imageUrl ?? input.image_url);
  let imageUrls;
  if (input.imageUrls === undefined && input.imageUrl === undefined && input.image_url === undefined) {
    try { imageUrls = JSON.parse(existing.image_urls || '[]'); } catch { imageUrls = []; }
    if (!Array.isArray(imageUrls)) imageUrls = [];
    if (imageUrls.length === 0 && existing.image_url) imageUrls = [existing.image_url];
  } else {
    imageUrls = (Array.isArray(input.imageUrls) ? input.imageUrls : imageUrl ? [imageUrl] : [])
      .slice(0, 8).map((value) => normalizeImageUrl(value)).filter(Boolean);
  }
  let sourcePositions = input.imagePositions;
  if (sourcePositions === undefined && input.imageUrls === undefined && input.imageUrl === undefined && input.image_url === undefined) {
    try { sourcePositions = JSON.parse(existing.image_positions || '[]'); } catch { sourcePositions = []; }
  }
  const imagePositions = normalizeImagePositions(sourcePositions, imageUrls.length);
  const imageChanged = input.imageUrls !== undefined || input.imageUrl !== undefined || input.image_url !== undefined;
  const styleIdentityChanged = name !== existing.name
    || brand !== (existing.brand ?? null)
    || category !== existing.category;
  const colorwayChanged = String(colorway ?? '').trim().toLowerCase() !== String(existing.colorway ?? '').trim().toLowerCase();
  await assertBarcodeFree(barcode, id);
  try {
    await withTransaction(async (executor) => {
      if (styleIdentityChanged) {
        await updateStyleIdentity({
          oldName: existing.name,
          oldBrand: existing.brand ?? null,
          oldCategory: existing.category,
          name,
          brand,
          category
        }, executor);
      }
      if (colorwayChanged && colorway) {
        const conflict = await findProductInColorway({ name, brand, category, colorway }, executor);
        if (conflict && Number(conflict.id) !== id) {
          throw new AppError('That style already has a colourway with this name. Choose another name to keep its sizes grouped correctly.');
        }
      }
      if (colorwayChanged) {
        await updateColorwayName({ name, brand, category, oldColorway: existing.colorway ?? null, colorway }, executor);
      }
      await updateProduct({ id, name, brand, colorway, category, size, barcode, imageUrl, imageUrls, imagePositions, price, cost, active, featured }, executor);
      if (imageChanged) {
        await updateColorwayImages({ name, brand, colorway, category, imageUrl, imageUrls, imagePositions }, executor);
      }
      if (userId) {
        const changes = {};
        for (const [field, before, after] of [
          ['name', existing.name, name],
          ['brand', existing.brand ?? null, brand],
          ['colorway', existing.colorway ?? null, colorway],
          ['category', existing.category, category],
          ['size', existing.size ?? null, size],
          ['barcode', existing.barcode ?? null, barcode],
          ['price', Number(existing.price), price],
          ['cost', Number(existing.cost), cost],
          ['active', Number(existing.active) === 1, active],
          ['featured', Number(existing.featured) === 1, featured]
        ]) {
          if (before !== after) changes[field] = { before, after };
        }
        if (imageChanged) changes.images = 'updated';
        if (Object.keys(changes).length) await addAudit(userId, 'product_variant_updated', 'product', id, { sku: existing.sku, changes }, executor);
      }
    });
  } catch (error) {
    if (isDuplicateBarcode(error)) {
      throw new AppError('That barcode is already used by another item.', 'BARCODE_EXISTS');
    }
    throw error;
  }
  return { id };
}

export async function createCustomer(input) {
  const name = required(input.name, 'Customer name');
  const phone = input.phone ? String(input.phone).trim() : null;

  if (phone && (await findCustomerByPhone(phone))) {
    throw new AppError('A customer with that phone number already exists.');
  }

  return insertCustomer({
    name,
    phone,
    email: input.email ? String(input.email).trim() : null,
    tags: input.tags ? String(input.tags).trim() : null,
    notes: input.notes ? String(input.notes).trim() : null,
    consentAt: input.consent ? new Date().toISOString() : null,
    creditLimit: nonNegativeNumber(input.creditLimit, 'Credit limit')
  });
}

export async function deactivateCustomer(user, input) {
  const id = Number(input.id);
  if (!Number.isInteger(id) || id <= 0) throw new AppError('Choose a customer.');

  await withTransaction(async (tx) => {
    await setCustomerInactive(id, tx);
    await addAudit(user.id, 'customer_deactivated', 'customer', id, null, tx);
  });
  return { id };
}

export async function editCustomer(input) {
  const id = Number(input.id);
  if (!Number.isInteger(id) || id <= 0) throw new AppError('Choose a customer.');
  const name = required(input.name, 'Customer name');
  const phone = input.phone ? String(input.phone).trim() : null;
  if (phone) {
    const existing = await findCustomerByPhone(phone);
    if (existing && Number(existing.id) !== id) {
      throw new AppError('A customer with that phone number already exists.');
    }
  }
  await updateCustomer({
    id,
    name,
    phone,
    email: input.email ? String(input.email).trim() : null,
    tags: input.tags ? String(input.tags).trim() : null,
    notes: input.notes ? String(input.notes).trim() : null,
    creditLimit: nonNegativeNumber(input.creditLimit, 'Credit limit'),
    active: input.active !== false && input.active !== 0
  });
  return { id };
}

export async function createUser(input) {
  const name = required(input.name, 'Staff name');
  const username = required(input.username, 'Username').toLowerCase();
  const role = requireOneOf(input.role, ['admin', 'cashier'], 'Role');

  if (await findUserByUsername(username)) {
    throw new AppError('That username is already taken.');
  }

  const branchId = role === 'cashier' ? Number(input.branchId) : null;
  if (role === 'cashier' && !branchId) {
    throw new AppError('Choose a branch for the cashier.');
  }

  let passwordHash = null;
  let pinHash = null;

  if (input.password) {
    const password = String(input.password);
    if (password.length < 8) throw new AppError('Password must be at least 8 characters.');
    passwordHash = hashPassword(password);
  }

  if (input.pin) {
    const pin = String(input.pin).trim();
    if (!/^\d{4,6}$/.test(pin)) throw new AppError('PIN must be 4 to 6 digits.');
    pinHash = hashPassword(pin);
  }

  if (!passwordHash && !pinHash) {
    throw new AppError('Set a password or a PIN for this user.');
  }

  return insertUser({
    name,
    username,
    passwordHash: passwordHash ?? hashPassword(crypto.randomBytes(24).toString('hex')),
    role,
    branchId,
    pinHash
  });
}

export async function editUser(input) {
  const id = Number(input.id);
  if (!Number.isInteger(id) || id <= 0) throw new AppError('Choose a staff member.');
  const existing = await findUserById(id);
  if (!existing) throw new AppError('Choose a staff member.');

  const name = required(input.name, 'Staff name');
  const username = required(input.username, 'Username').toLowerCase();
  const role = requireOneOf(input.role, ['admin', 'cashier'], 'Role');
  const usernameOwner = await findUserByUsername(username);
  if (usernameOwner && Number(usernameOwner.id) !== id) {
    throw new AppError('That username is already taken.');
  }

  const branchId = role === 'cashier' ? Number(input.branchId) : null;
  if (role === 'cashier' && !branchId) {
    throw new AppError('Choose a branch for the cashier.');
  }

  let passwordHash;
  let pinHash;
  if (input.password) {
    const password = String(input.password);
    if (password.length < 8) throw new AppError('Password must be at least 8 characters.');
    passwordHash = hashPassword(password);
  }
  if (input.pin) {
    const pin = String(input.pin).trim();
    if (!/^\d{4,6}$/.test(pin)) throw new AppError('PIN must be 4 to 6 digits.');
    pinHash = hashPassword(pin);
  }

  await updateUser({
    id,
    name,
    username,
    role,
    branchId,
    active: input.active !== false && input.active !== 0,
    passwordHash,
    pinHash
  });
  return { id };
}
