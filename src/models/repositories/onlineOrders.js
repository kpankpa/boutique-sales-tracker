import { database } from '../database';

const orderColumns = `o.id, o.reference, o.status, o.branch_id, b.name AS branch_name,
  o.customer_id, o.customer_name, o.customer_phone, o.customer_email,
  o.delivery_option, o.delivery_address, o.delivery_fee, o.delivery_fee_status, o.note, o.subtotal, o.total, o.currency,
  o.payment_channel, o.payment_reference, o.paid_at, o.sale_id, o.receipt_no,
  o.fulfilment_error, o.created_at, o.updated_at`;

export async function insertOnlineOrder({
  reference,
  branchId,
  customerId,
  customerName,
  customerPhone,
  customerEmail,
  deliveryOption,
  deliveryAddress,
  deliveryFee,
  deliveryFeeStatus = 'fixed',
  idempotencyKey = null,
  checkoutFingerprint = null,
  note,
  subtotal,
  total,
  currency = 'GHS'
}, executor = database) {
  const result = await executor.execute({
    sql: `INSERT INTO online_orders
          (reference, branch_id, customer_id, customer_name, customer_phone, customer_email,
           delivery_option, delivery_address, delivery_fee, delivery_fee_status, note, subtotal, total, currency,
           idempotency_key, checkout_fingerprint)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    args: [
      reference,
      branchId,
      customerId || null,
      customerName,
      customerPhone,
      customerEmail,
      deliveryOption,
      deliveryAddress || null,
      deliveryFee,
      deliveryFeeStatus,
      note ?? null,
      subtotal,
      total,
      currency,
      idempotencyKey,
      checkoutFingerprint
    ]
  });
  return Number(result.lastInsertRowid);
}

export async function insertOnlineOrderLines(orderId, lines, executor = database) {
  const statements = lines.map((line) => ({
    sql: `INSERT INTO online_order_lines
          (order_id, product_id, sku_snapshot, name_snapshot, size_snapshot, qty, unit_price, line_total)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    args: [
      orderId,
      line.productId,
      line.sku,
      line.name,
      line.size ?? null,
      line.qty,
      line.unitPrice,
      line.lineTotal
    ]
  }));
  await executor.batch(statements, 'write');
}

export async function findOnlineOrderByReference(reference, executor = database) {
  const result = await executor.execute({
    sql: `SELECT ${orderColumns}, o.checkout_fingerprint, o.authorization_url
          FROM online_orders o
          LEFT JOIN branches b ON b.id = o.branch_id
          WHERE o.reference = ?`,
    args: [reference]
  });
  return result.rows[0] ?? null;
}

export async function findOnlineOrderByIdempotencyKey(idempotencyKey) {
  const result = await database.execute({
    sql: `SELECT ${orderColumns}, o.checkout_fingerprint, o.authorization_url
          FROM online_orders o
          LEFT JOIN branches b ON b.id = o.branch_id
          WHERE o.idempotency_key = ?`,
    args: [idempotencyKey]
  });
  return result.rows[0] ?? null;
}

export async function findOnlineOrderLines(orderId, executor = database) {
  const result = await executor.execute({
    sql: `SELECT product_id, sku_snapshot, name_snapshot, size_snapshot,
                 qty, unit_price, line_total
          FROM online_order_lines
          WHERE order_id = ?
          ORDER BY id ASC`,
    args: [orderId]
  });
  return result.rows.map((row) => ({
    productId: Number(row.product_id),
    sku: row.sku_snapshot,
    name: row.name_snapshot,
    size: row.size_snapshot,
    qty: Number(row.qty),
    unitPrice: Number(row.unit_price),
    lineTotal: Number(row.line_total)
  }));
}

export async function findOnlineOrderWithLines(reference) {
  const order = await findOnlineOrderByReference(reference);
  if (!order) return null;
  order.lines = await findOnlineOrderLines(order.id);
  return order;
}

export async function listOnlineOrders({ limit = 100 } = {}) {
  const result = await database.execute({
    sql: `SELECT ${orderColumns}
          FROM online_orders o
          LEFT JOIN branches b ON b.id = o.branch_id
          ORDER BY o.id DESC
          LIMIT ?`,
    args: [Math.max(1, Math.min(500, Number(limit) || 100))]
  });
  return result.rows.map((row) => ({
    ...row,
    needsAction: row.status === 'paid' && !row.sale_id
  }));
}

const updateColumns = new Set([
  'status',
  'customer_id',
  'payment_channel',
  'payment_reference',
  'authorization_url',
  'paid_at',
  'sale_id',
  'receipt_no',
  'fulfilment_error'
]);

export async function updateOnlineOrder(reference, fields = {}, executor = database) {
  const entries = Object.entries(fields).filter(([key]) => updateColumns.has(key));
  if (!entries.length) return;
  const assignments = entries.map(([key]) => `${key} = ?`).join(', ');
  await executor.execute({
    sql: `UPDATE online_orders
          SET ${assignments}, updated_at = CURRENT_TIMESTAMP
          WHERE reference = ?`,
    args: [...entries.map(([, value]) => value), reference]
  });
}

export async function updateOnlineOrderUnlessPaid(reference, fields = {}, executor = database) {
  const entries = Object.entries(fields).filter(([key]) => updateColumns.has(key));
  if (!entries.length) return;
  const assignments = entries.map(([key]) => `${key} = ?`).join(', ');
  await executor.execute({
    sql: `UPDATE online_orders
          SET ${assignments}, updated_at = CURRENT_TIMESTAMP
          WHERE reference = ? AND status <> 'paid' AND sale_id IS NULL`,
    args: [...entries.map(([, value]) => value), reference]
  });
}

export async function claimOnlineOrderFulfilment(reference, lockedAt, staleBefore, executor = database) {
  const result = await executor.execute({
    sql: `UPDATE online_orders
          SET fulfilment_lock_at = ?, updated_at = CURRENT_TIMESTAMP
          WHERE reference = ?
            AND status = 'paid'
            AND sale_id IS NULL
            AND (fulfilment_lock_at IS NULL OR fulfilment_lock_at < ?)`,
    args: [lockedAt, reference, staleBefore]
  });
  return Number(result.rowsAffected) > 0;
}

export async function releaseOnlineOrderFulfilment(reference, lockedAt, executor = database) {
  await executor.execute({
    sql: `UPDATE online_orders
          SET fulfilment_lock_at = NULL, updated_at = CURRENT_TIMESTAMP
          WHERE reference = ? AND fulfilment_lock_at = ?`,
    args: [reference, lockedAt]
  });
}
