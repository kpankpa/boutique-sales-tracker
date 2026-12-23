import { database, isPostgres } from '../database';
import { AppError } from '../errors';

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

export async function recordStockMovement(branchId, productId, delta, reason, reference, userId, executor = database) {
  await executor.execute({
    sql: `INSERT INTO stock_movements (branch_id, product_id, delta, reason, reference, user_id)
          VALUES (?, ?, ?, ?, ?, ?)`,
    args: [branchId, productId, delta, reason, reference, userId]
  });
}

export async function listStockMovements({ branchId = null, productId = null, limit = 100, reason = null } = {}) {
  let where = '1=1';
  const args = [];
  if (branchId) { where += ' AND m.branch_id = ?'; args.push(branchId); }
  if (productId) { where += ' AND m.product_id = ?'; args.push(productId); }
  if (reason) { where += ' AND m.reason = ?'; args.push(reason); }
  args.push(limit);
  const result = await database.execute({
    sql: `SELECT m.id, m.delta, m.reason, m.reference, m.created_at,
                 b.name AS branch_name, p.sku, p.name AS product_name, p.brand, p.colorway, p.category, p.size,
                 u.name AS user_name
          FROM stock_movements m
          JOIN branches b ON b.id = m.branch_id
          JOIN products p ON p.id = m.product_id
          LEFT JOIN users u ON u.id = m.user_id
          WHERE ${where}
          ORDER BY m.created_at DESC
          LIMIT ?`,
    args
  });
  return result.rows;
}

export async function listStockByStyle(branchId = null) {
  const where = branchId ? 'WHERE s.branch_id = ?' : '';
  const args = branchId ? [branchId] : [];
  const styleKey = "COALESCE(NULLIF(p.style_code, ''), LOWER(TRIM(COALESCE(p.brand, ''))) || '|' || LOWER(TRIM(p.name)))";
  const colorAgg = isPostgres
    ? "STRING_AGG(DISTINCT COALESCE(NULLIF(p.colorway, ''), ''), ',')"
    : "GROUP_CONCAT(DISTINCT p.colorway)";
  const sizeAgg = isPostgres
    ? "STRING_AGG(DISTINCT COALESCE(NULLIF(p.size, ''), ''), ',')"
    : "GROUP_CONCAT(DISTINCT p.size)";
  const result = await database.execute({
    sql: `SELECT ${styleKey} AS style_code, p.name, p.brand, p.category,
                 ${colorAgg} AS colorways,
                 ${sizeAgg} AS sizes,
                 SUM(s.qty) AS total_units,
                 COUNT(DISTINCT p.id) AS variants,
                 COUNT(DISTINCT CASE WHEN s.qty > 0 THEN p.id END) AS variants_in_stock
          FROM stock s
          JOIN products p ON p.id = s.product_id
          ${where}
          GROUP BY ${styleKey}, p.name, p.brand, p.category
          ORDER BY p.name ASC, p.brand ASC`,
    args
  });
  return result.rows.map((row) => ({
    ...row,
    colorways: String(row.colorways || '').split(',').map((s) => s.trim()).filter(Boolean),
    sizes: String(row.sizes || '').split(',').map((s) => s.trim()).filter(Boolean),
    total_units: Number(row.total_units) || 0,
    variants: Number(row.variants) || 0,
    variants_in_stock: Number(row.variants_in_stock) || 0
  }));
}

export async function createStockCount(branchId, userId, note, executor = database) {
  const result = await executor.execute({
    sql: `INSERT INTO stock_counts (branch_id, counted_by, note) VALUES (?, ?, ?)`,
    args: [branchId, userId, note]
  });
  return Number(result.lastInsertRowid);
}

export async function listStockCounts(branchId = null, limit = 50) {
  const where = branchId ? 'WHERE c.branch_id = ?' : '';
  const args = branchId ? [branchId, limit] : [limit];
  const result = await database.execute({
    sql: `SELECT c.id, c.branch_id, b.name AS branch_name, c.status, c.counted_by, c.counted_at,
                 c.reconciled_by, c.reconciled_at, c.note, c.created_at,
                 u.name AS counted_by_name
          FROM stock_counts c
          JOIN branches b ON b.id = c.branch_id
          LEFT JOIN users u ON u.id = c.counted_by
          ${where}
          ORDER BY c.created_at DESC
          LIMIT ?`,
    args
  });
  return result.rows;
}

export async function getStockCountLines(countId, executor = database) {
  const result = await executor.execute({
    sql: `SELECT l.id, l.product_id, l.counted_qty, l.system_qty, l.variance, l.reconciled,
                 p.sku, p.name AS product_name, p.brand, p.colorway, p.category, p.size
          FROM stock_count_lines l
          JOIN products p ON p.id = l.product_id
          WHERE l.count_id = ?
          ORDER BY p.name ASC, p.size ASC`,
    args: [countId]
  });
  return result.rows;
}

export async function getStockCount(countId, executor = database) {
  const result = await executor.execute({
    sql: `SELECT id, branch_id, status FROM stock_counts WHERE id = ?`,
    args: [countId]
  });
  return result.rows[0] || null;
}

export async function recordStockCountLine(countId, productId, countedQty, executor = database) {
  const count = await getStockCount(countId, executor);
  if (!count) throw new AppError('Stock count not found.');
  if (String(count.status) !== 'open') throw new AppError('Stock count is already reconciled.');

  const systemResult = await executor.execute({
    sql: `SELECT qty FROM stock WHERE branch_id = ? AND product_id = ?`,
    args: [count.branch_id, productId]
  });
  const systemQty = Number(systemResult.rows[0]?.qty ?? 0);
  const variance = Number(countedQty) - systemQty;
  await executor.execute({
    sql: `INSERT INTO stock_count_lines (count_id, product_id, counted_qty, system_qty, variance)
          VALUES (?, ?, ?, ?, ?)
          ON CONFLICT(count_id, product_id) DO UPDATE SET
            counted_qty = excluded.counted_qty,
            system_qty = excluded.system_qty,
            variance = excluded.variance,
            reconciled = 0`,
    args: [countId, productId, countedQty, systemQty, variance]
  });
  return { countId, productId, countedQty, systemQty, variance };
}

export async function reconcileStockCount(countId, userId, executor = database) {
  const count = await getStockCount(countId, executor);
  if (!count) throw new AppError('Stock count not found.');
  if (String(count.status) === 'reconciled') {
    return { countId, branchId: Number(count.branch_id), applied: 0, alreadyReconciled: true };
  }

  const lines = await getStockCountLines(countId, executor);
  const branchId = Number(count.branch_id);
  let applied = 0;

  for (const line of lines) {
    const variance = Number(line.variance || 0);
    const already = Number(line.reconciled) === 1;
    if (!already && variance !== 0) {
      await adjustStock(branchId, Number(line.product_id), variance, executor);
      await recordStockMovement(branchId, Number(line.product_id), variance, 'stock_count', `count-${countId}`, userId, executor);
      applied += 1;
    }
    if (!already) {
      await executor.execute({
        sql: `UPDATE stock_count_lines SET reconciled = 1 WHERE id = ?`,
        args: [line.id]
      });
    }
  }

  await executor.execute({
    sql: `UPDATE stock_counts SET status = 'reconciled', reconciled_by = ?, reconciled_at = CURRENT_TIMESTAMP WHERE id = ?`,
    args: [userId, countId]
  });

  return { countId, branchId, applied, alreadyReconciled: false };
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
