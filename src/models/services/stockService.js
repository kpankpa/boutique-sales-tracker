import { withTransaction } from '../database';
import { AppError } from '../errors';
import { addAudit, adjustStock, getStockQty, recordStockMovement } from '../repositories/activity';
import { findProductBySku, findProductByBarcode } from '../repositories/products';
import { required } from '../validation';

function assertBranchAccess(user, branchId) {
  if (user.role === 'cashier' && user.branchId && Number(user.branchId) !== branchId) {
    throw new AppError('You can only adjust stock in your own branch.', 'BRANCH_DENIED');
  }
}

function resolveProduct(input) {
  const sku = input.sku ? String(input.sku).trim().toUpperCase() : null;
  const barcode = input.barcode ? String(input.barcode).trim() : null;
  if (!sku && !barcode) throw new AppError('Provide an item code or barcode.');
  return { sku, barcode };
}

async function findProduct(sku, barcode) {
  if (sku) {
    const product = await findProductBySku(sku);
    if (product) return product;
  }
  if (barcode) {
    const product = await findProductByBarcode(barcode);
    if (product) return product;
  }
  throw new AppError('That item code or barcode is not in the catalogue.');
}

export async function adjustStockFromInput(user, input) {
  const branchId = Number(input.branchId);
  if (!branchId) throw new AppError('Choose a branch.');
  assertBranchAccess(user, branchId);

  const { sku, barcode } = resolveProduct(input);
  const product = await findProduct(sku, barcode);

  const delta = Number(input.delta);
  if (!Number.isFinite(delta) || delta === 0) {
    throw new AppError('Enter a non-zero quantity change.');
  }
  if (user.role === 'cashier' && delta < 0) {
    throw new AppError('Only an admin can reduce stock.', 'ADMIN_REQUIRED');
  }

  const reason = input.reason || (delta > 0 ? 'stock_in' : 'stock_out');
  const reference = input.reference || null;

  return withTransaction(async (tx) => {
    const current = (await getStockQty(branchId, product.id, tx)) ?? 0;
    const next = current + delta;
    if (next < 0) {
      throw new AppError(
        'Stock cannot be negative.',
        'INSUFFICIENT_STOCK',
        { sku: product.sku, requested: -delta, available: current }
      );
    }

    await adjustStock(branchId, product.id, delta, tx);
    await recordStockMovement(branchId, product.id, delta, reason, reference, user.id, tx);
    await addAudit(
      user.id,
      'stock_adjusted',
      'stock',
      product.id,
      { branchId, sku: product.sku, delta, qty: next, reason, reference },
      tx
    );

    return { branchId, productId: product.id, sku: product.sku, qty: next, reason, reference };
  });
}

export async function batchAdjustStockFromInput(user, input) {
  const branchId = Number(input.branchId);
  if (!branchId) throw new AppError('Choose a branch.');
  assertBranchAccess(user, branchId);

  const lines = Array.isArray(input.lines) ? input.lines : [];
  if (!lines.length) throw new AppError('Add at least one item to adjust.');

  const reason = input.reason || 'stock_in';
  const reference = input.reference || null;

  const prepared = [];
  for (const line of lines) {
    const { sku, barcode } = resolveProduct(line);
    const product = await findProduct(sku, barcode);
    const delta = Number(line.delta);
    if (!Number.isFinite(delta) || delta === 0) {
      throw new AppError(`Invalid quantity for ${sku || barcode}.`);
    }
    if (user.role === 'cashier' && delta < 0) {
      throw new AppError('Only an admin can reduce stock.', 'ADMIN_REQUIRED');
    }
    prepared.push({ product, delta, sku: line.sku || barcode || '' });
  }

  return withTransaction(async (tx) => {
    const results = [];
    for (const { product, delta, sku } of prepared) {
      const current = (await getStockQty(branchId, product.id, tx)) ?? 0;
      const next = current + delta;
      if (next < 0) {
        throw new AppError(
          'Stock cannot be negative.',
          'INSUFFICIENT_STOCK',
          { sku: product.sku, requested: -delta, available: current }
        );
      }
      await adjustStock(branchId, product.id, delta, tx);
      await recordStockMovement(branchId, product.id, delta, reason, reference, user.id, tx);
      await addAudit(
        user.id,
        'stock_adjusted',
        'stock',
        product.id,
        { branchId, sku: product.sku, delta, qty: next, reason, reference },
        tx
      );
      results.push({ branchId, productId: product.id, sku: product.sku, qty: next, delta });
    }
    return { branchId, reason, reference, results };
  });
}
