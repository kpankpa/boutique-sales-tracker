import crypto from 'node:crypto';
import { AppError } from '../errors';
import { withTransaction } from '../database';
import { addAudit, addOutboxEvent, adjustStock, getStockQty } from '../repositories/activity';
import { findProductBySku } from '../repositories/products';
import { findSaleByClientRef, insertSale, insertSaleLines } from '../repositories/sales';
import { findCustomerById } from '../repositories/customers';
import { displayProductName } from '../productOptions';
import { nonNegativeNumber, positiveNumber, requireOneOf, required } from '../validation';
import { notifyOwner } from './ownerNotificationService';

const paymentMethods = ['cash', 'momo', 'card', 'credit'];
const referencePaymentMethods = new Set(['momo', 'card']);

function makeReceiptNumber() {
  const stamp = Date.now().toString(36).toUpperCase();
  const suffix = Math.floor(Math.random() * 90 + 10);
  return `R-${stamp}-${suffix}`;
}

function clientReference(input) {
  if (input.clientRef === undefined || input.clientRef === null || input.clientRef === '') {
    return crypto.randomUUID();
  }
  const reference = String(input.clientRef).trim();
  if (reference.length > 100) throw new AppError('Sale reference is too long.');
  return reference;
}

// MoMo and card payments must carry the reference from the payment provider so
// the sale can be reconciled later. Cash and credit sales never store one.
function transactionReference(input, paymentMethod) {
  if (!referencePaymentMethods.has(paymentMethod)) return null;
  const label = paymentMethod === 'momo' ? 'MoMo transaction ID' : 'Card transaction ID';
  const reference = required(input.transactionRef, label);
  if (reference.length > 100) throw new AppError(`${label} is too long.`);
  return reference;
}

function buildLines(items) {
  return items.map((item) => {
    const qty = positiveNumber(item.qty, 'Quantity');
    const product = item.product;
    return {
      productId: product.id,
      sku: product.sku,
      name: displayProductName(product.name, product.size, product.colorway, product.brand),
      size: product.size ?? null,
      qty,
      unitPrice: product.price,
      lineTotal: Number((product.price * qty).toFixed(2))
    };
  });
}

function isDuplicateReference(error) {
  const message = String(error.message);
  return message.includes('sales.client_ref') || message.includes('idx_sales_client_ref');
}

export async function recordSale(user, input) {
  const branchId = user.branchId ?? input.branchId ?? null;
  if (!branchId) {
    throw new AppError('Choose a branch before recording a sale.');
  }

  const clientRef = clientReference(input);
  const existing = await findSaleByClientRef(clientRef);
  if (existing) {
    return {
      saleId: existing.id,
      receiptNo: existing.receipt_no,
      total: existing.total,
      transactionRef: existing.transaction_ref ?? null,
      replayed: true
    };
  }

  const paymentMethod = requireOneOf(input.paymentMethod, paymentMethods, 'Payment method');
  const transactionRef = transactionReference(input, paymentMethod);
  const items = Array.isArray(input.items) ? input.items : [];
  if (items.length === 0) {
    throw new AppError('Add at least one item to the sale.');
  }

  const resolvedItems = await Promise.all(items.map(async (item) => ({
    qty: item.qty,
    product: await findProductBySku(required(item.sku, 'Item code'))
  })));

  const missing = resolvedItems.find((item) => !item.product);
  if (missing) {
    throw new AppError('One of the item codes is not in the catalogue.');
  }

  const lines = buildLines(resolvedItems);
  const subtotal = Number(lines.reduce((sum, line) => sum + line.lineTotal, 0).toFixed(2));
  const discount = nonNegativeNumber(input.discount, 'Discount');
  if (discount > subtotal) {
    throw new AppError('Discount cannot be more than the sale total.');
  }

  if (input.customerId) {
    const customer = await findCustomerById(input.customerId);
    if (!customer) throw new AppError('Selected customer was not found.');
  }

  const deliveryFee = nonNegativeNumber(input.deliveryFee, 'Delivery fee');
  const total = Number((subtotal - discount + deliveryFee).toFixed(2));
  const receiptNo = makeReceiptNumber();

  try {
    const result = await withTransaction(async (tx) => {
      const stock = new Map();
      for (const line of lines) {
        const qty = await getStockQty(branchId, line.productId, tx);
        if (qty !== null && qty < line.qty) {
          throw new AppError(
            `Not enough stock for ${line.name}. Only ${qty} left.`,
            'INSUFFICIENT_STOCK',
            { sku: line.sku, name: line.name, requested: line.qty, available: qty }
          );
        }
        stock.set(line.productId, qty);
      }

      const saleId = await insertSale({
        receiptNo,
        branchId,
        userId: user.id,
        customerId: input.customerId ?? null,
        paymentMethod,
        subtotal,
        discount,
        deliveryFee,
        total,
        clientRef,
        transactionRef
      }, tx);

      await insertSaleLines(saleId, lines, tx);

      for (const line of lines) {
        if (stock.get(line.productId) !== null) {
          await adjustStock(branchId, line.productId, -line.qty, tx);
        }
      }

      await addOutboxEvent('sale_created', saleId, {
        receiptNo,
        branchId,
        cashier: user.name,
        paymentMethod,
        transactionRef,
        total,
        lines: lines.map((line) => ({ sku: line.sku, size: line.size, qty: line.qty }))
      }, tx);

      await addAudit(user.id, 'sale_created', 'sale', saleId, { receiptNo, total, transactionRef }, tx);

      return { saleId, receiptNo, total, transactionRef };
    });

    // Owner notification is best-effort and must never fail a recorded sale.
    await notifyOwner('sale_created', {
      receiptNo: result.receiptNo,
      total: result.total,
      paymentMethod,
      transactionRef,
      cashier: user.name,
      branchId,
      lines
    }, { outboxEventType: 'sale_created', outboxEntityId: result.saleId });

    return result;
  } catch (error) {
    if (!isDuplicateReference(error)) throw error;
    const replayed = await findSaleByClientRef(clientRef);
    if (!replayed) throw error;
    return {
      saleId: replayed.id,
      receiptNo: replayed.receipt_no,
      total: replayed.total,
      transactionRef: replayed.transaction_ref ?? null,
      replayed: true
    };
  }
}

// Records a sale that has already been paid for online (Paystack). The line
// prices are the ones agreed at checkout, so the customer is charged exactly
// what they saw even if the catalogue price changes before the webhook lands.
// It is idempotent on clientRef so callback + webhook cannot double-sell.
export async function recordPrepaidSale({
  branchId,
  userId,
  customerId = null,
  paymentMethod = 'online',
  transactionRef = null,
  clientRef,
  lines,
  discount = 0,
  deliveryFee = 0,
  customerName = null,
  deliveryOption = null,
  paymentReference = null
}) {
  if (!branchId) throw new AppError('Choose a fulfilment branch before recording the sale.');
  const reference = clientReference({ clientRef });
  const existing = await findSaleByClientRef(reference);
  if (existing) {
    return {
      saleId: existing.id,
      receiptNo: existing.receipt_no,
      total: existing.total,
      transactionRef: existing.transaction_ref ?? null,
      replayed: true
    };
  }

  if (!Array.isArray(lines) || lines.length === 0) {
    throw new AppError('An online order must contain at least one item.');
  }
  const cleanLines = lines.map((line) => ({
    productId: Number(line.productId),
    sku: String(line.sku || '').trim(),
    name: String(line.name || '').trim(),
    size: line.size ?? null,
    qty: positiveNumber(line.qty, 'Quantity'),
    unitPrice: nonNegativeNumber(line.unitPrice, 'Unit price'),
    lineTotal: nonNegativeNumber(line.lineTotal, 'Line total')
  }));
  const subtotal = Number(cleanLines.reduce((sum, line) => sum + line.lineTotal, 0).toFixed(2));
  const safeDiscount = nonNegativeNumber(discount, 'Discount');
  if (safeDiscount > subtotal) {
    throw new AppError('Discount cannot be more than the sale total.');
  }
  const safeDelivery = nonNegativeNumber(deliveryFee, 'Delivery fee');
  const total = Number((subtotal - safeDiscount + safeDelivery).toFixed(2));
  const receiptNo = makeReceiptNumber();

  try {
    const result = await withTransaction(async (tx) => {
      const stock = new Map();
      for (const line of cleanLines) {
        const qty = await getStockQty(branchId, line.productId, tx);
        const available = qty === null ? 0 : Number(qty);
        if (available < line.qty) {
          throw new AppError(
            `Not enough stock for ${line.name}. Only ${available} left.`,
            'INSUFFICIENT_STOCK',
            { sku: line.sku, name: line.name, requested: line.qty, available }
          );
        }
        stock.set(line.productId, available);
      }

      const saleId = await insertSale({
        receiptNo,
        branchId,
        userId,
        customerId,
        paymentMethod,
        subtotal,
        discount: safeDiscount,
        deliveryFee: safeDelivery,
        total,
        clientRef: reference,
        transactionRef
      }, tx);

      await insertSaleLines(saleId, cleanLines, tx);

      for (const line of cleanLines) {
        await adjustStock(branchId, line.productId, -line.qty, tx);
      }

      await addOutboxEvent('online_order_paid', saleId, {
        receiptNo,
        branchId,
        paymentMethod,
        transactionRef,
        subtotal,
        deliveryFee: safeDelivery,
        total,
        lines: cleanLines.map((line) => ({ sku: line.sku, size: line.size, qty: line.qty }))
      }, tx);

      await addAudit(userId, 'online_order_paid', 'sale', saleId, {
        receiptNo,
        total,
        deliveryFee: safeDelivery,
        transactionRef
      }, tx);

      return { saleId, receiptNo, total, subtotal, deliveryFee: safeDelivery, transactionRef };
    });

    // Owner notification is best-effort and must never fail an already-paid order.
    await notifyOwner('online_order_paid', {
      receiptNo: result.receiptNo,
      total: result.total,
      paymentReference: paymentReference || transactionRef,
      customerName,
      deliveryOption,
      lines: cleanLines
    }, { outboxEventType: 'online_order_paid', outboxEntityId: result.saleId });

    return result;
  } catch (error) {
    if (!isDuplicateReference(error)) throw error;
    const replayed = await findSaleByClientRef(reference);
    if (!replayed) throw error;
    return {
      saleId: replayed.id,
      receiptNo: replayed.receipt_no,
      total: replayed.total,
      transactionRef: replayed.transaction_ref ?? null,
      replayed: true
    };
  }
}
