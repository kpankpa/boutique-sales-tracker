import { database } from '../database';

export async function getStockQty(branchId, productId, executor = database) {
  const result = await executor.execute({
    sql: 'SELECT qty FROM stock WHERE branch_id = ? AND product_id = ?',
    args: [branchId, productId]
  });
  return result.rows[0] ? Number(result.rows[0].qty) : null;
}

export async function adjustStock(branchId, productId, quantityChange, executor = database) {
  await executor.execute({
    sql: `INSERT INTO stock (branch_id, product_id, qty) VALUES (?, ?, ?)
          ON CONFLICT(branch_id, product_id) DO UPDATE SET qty = stock.qty + excluded.qty`,
    args: [branchId, productId, quantityChange]
  });
}

export async function listStock({ limit = 200, branchId = null } = {}) {
  const where = branchId ? 'WHERE s.branch_id = ?' : '';
  const args = branchId ? [branchId, limit] : [limit];
  const result = await database.execute({
    sql: `SELECT b.id AS branch_id, b.name AS branch_name,
                 p.id AS product_id, p.sku, p.name AS product_name, p.brand, p.colorway, p.category, p.size,
                 s.qty, s.low_at
          FROM stock s
          JOIN branches b ON b.id = s.branch_id
          JOIN products p ON p.id = s.product_id
          ${where}
          ORDER BY b.name ASC, p.name ASC, p.size ASC, p.sku ASC
          LIMIT ?`,
    args
  });
  return result.rows;
}

// Storefront availability is a summed signal, not a reservation. Grouping by
// only the aggregated key keeps this valid on both SQLite and PostgreSQL.
export async function listStockTotals(branchId = null) {
  const id = Number(branchId);
  if (!Number.isInteger(id) || id <= 0) return [];
  const result = await database.execute({
    sql: `SELECT s.product_id, SUM(s.qty) AS units
          FROM stock s
          JOIN branches b ON b.id = s.branch_id
          WHERE b.active = 1 AND s.branch_id = ?
          GROUP BY s.product_id`,
    args: [id]
  });
  return result.rows.map((row) => ({
    productId: Number(row.product_id),
    units: Math.max(0, Number(row.units) || 0)
  }));
}

export async function listLowStock(limit = 20) {
  const result = await database.execute({
    sql: `SELECT b.name AS branch_name, p.sku, p.name, p.brand, p.colorway, p.category, p.size, s.qty, s.low_at
          FROM stock s
          JOIN products p ON p.id = s.product_id
          JOIN branches b ON b.id = s.branch_id
          WHERE s.qty <= s.low_at
          ORDER BY s.qty ASC
          LIMIT ?`,
    args: [limit]
  });
  return result.rows;
}

export async function addOutboxEvent(eventType, entityId, payload, executor = database) {
  await executor.execute({
    sql: `INSERT INTO notification_outbox (event_type, entity_id, payload)
          VALUES (?, ?, ?)`,
    args: [eventType, entityId, JSON.stringify(payload)]
  });
}

export async function listOutboxEvents(limit = 50) {
  const result = await database.execute({
    sql: `SELECT id, event_type, entity_id, payload, status, created_at, sent_at, attempts, last_error, channel, recipient
          FROM notification_outbox
          ORDER BY id DESC
          LIMIT ?`,
    args: [limit]
  });
  return result.rows.map((row) => ({
    ...row,
    payload: row.payload ? JSON.parse(row.payload) : null
  }));
}

export async function markOutboxSent(id, { channel = null, recipient = null } = {}, executor = database) {
  await executor.execute({
    sql: `UPDATE notification_outbox
          SET status = 'sent', sent_at = CURRENT_TIMESTAMP, attempts = COALESCE(attempts, 0) + 1,
              last_error = NULL, channel = COALESCE(?, channel), recipient = COALESCE(?, recipient)
          WHERE id = ?`,
    args: [channel, recipient, id]
  });
}

export async function markOutboxFailed(id, error, { channel = null, recipient = null } = {}, executor = database) {
  await executor.execute({
    sql: `UPDATE notification_outbox
          SET status = 'failed', attempts = COALESCE(attempts, 0) + 1, last_error = ?,
              channel = COALESCE(?, channel), recipient = COALESCE(?, recipient)
          WHERE id = ?`,
    args: [String(error || 'Unknown error').slice(0, 500), channel, recipient, id]
  });
}

export async function markOutboxSkipped(id, reason, { channel = null, recipient = null } = {}, executor = database) {
  await executor.execute({
    sql: `UPDATE notification_outbox
          SET status = 'skipped', last_error = ?, channel = COALESCE(?, channel), recipient = COALESCE(?, recipient)
          WHERE id = ?`,
    args: [String(reason || 'Skipped').slice(0, 500), channel, recipient, id]
  });
}

export async function addAudit(userId, action, entity, entityId, meta, executor = database) {
  await executor.execute({
    sql: `INSERT INTO audit_log (user_id, action, entity, entity_id, meta)
          VALUES (?, ?, ?, ?, ?)`,
    args: [userId, action, entity, entityId, meta ? JSON.stringify(meta) : null]
  });
}

export async function listAudit(limit = 50) {
  const result = await database.execute({
    sql: `SELECT a.id, a.action, a.entity, a.entity_id, a.meta, a.created_at, u.name AS user_name
          FROM audit_log a
          LEFT JOIN users u ON u.id = a.user_id
          ORDER BY a.id DESC
          LIMIT ?`,
    args: [limit]
  });
  return result.rows.map((row) => ({
    ...row,
    meta: row.meta ? JSON.parse(row.meta) : null
  }));
}

export async function addCreditPayment(customerId, saleId, amount) {
  await database.execute({
    sql: 'INSERT INTO credit_payments (customer_id, sale_id, amount) VALUES (?, ?, ?)',
    args: [customerId, saleId, amount]
  });
}


export async function markLatestOutboxEvent(eventType, entityId, { status, error = null, channel = null, recipient = null } = {}, executor = database) {
  const result = await executor.execute({
    sql: `SELECT id FROM notification_outbox WHERE event_type = ? AND entity_id = ? ORDER BY id DESC LIMIT 1`,
    args: [eventType, entityId]
  });
  const row = result.rows[0];
  if (!row?.id) return null;
  if (status === 'sent') await markOutboxSent(row.id, { channel, recipient }, executor);
  else if (status === 'failed') await markOutboxFailed(row.id, error, { channel, recipient }, executor);
  else if (status === 'skipped') await markOutboxSkipped(row.id, error, { channel, recipient }, executor);
  return row.id;
}
