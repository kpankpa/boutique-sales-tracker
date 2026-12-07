import { AppError } from '../errors';
import { addShopEvent, isAllowedShopEvent, listShopEventSummary, listShopEventsByName } from '../repositories/shopEvents';
import { database } from '../database';

const MAX_SESSION_KEY = 64;
const MAX_CATEGORY = 40;
const MAX_META_KEYS = 6;

function cleanSessionKey(value) {
  const key = String(value || '').trim().slice(0, MAX_SESSION_KEY);
  return /^[a-zA-Z0-9_-]+$/.test(key) ? key : '';
}

function cleanCategory(value) {
  return String(value || '').trim().slice(0, MAX_CATEGORY) || null;
}

function cleanMeta(meta) {
  if (!meta || typeof meta !== 'object' || Array.isArray(meta)) return null;
  const out = {};
  for (const [key, raw] of Object.entries(meta).slice(0, MAX_META_KEYS)) {
    if (!/^[a-zA-Z0-9_]{1,24}$/.test(key)) continue;
    if (typeof raw === 'string') out[key] = raw.slice(0, 40);
    else if (typeof raw === 'number' && Number.isFinite(raw)) out[key] = Math.round(raw * 100) / 100;
    else if (typeof raw === 'boolean') out[key] = raw;
  }
  return Object.keys(out).length ? out : null;
}

export async function recordShopEvent(input = {}) {
  const eventName = String(input.eventName || '').trim();
  if (!isAllowedShopEvent(eventName)) {
    throw new AppError('Unknown shop event.');
  }
  const productId = Number(input.productId);
  await addShopEvent({
    eventName,
    sessionKey: cleanSessionKey(input.sessionKey),
    productId: Number.isInteger(productId) ? productId : null,
    category: cleanCategory(input.category),
    meta: cleanMeta(input.meta)
  });
  return { ok: true };
}

export async function getShopAnalytics(days = 14) {
  const summary = await listShopEventSummary(days);
  const windowDays = Math.max(1, Math.min(90, Number(days) || 14));
  const since = new Date(Date.now() - windowDays * 24 * 60 * 60 * 1000).toISOString();

  const topPurchased = await database.execute({
    sql: `SELECT sl.sku_snapshot AS sku,
                 sl.name_snapshot AS name,
                 sl.size_snapshot AS size,
                 SUM(sl.qty) AS qty_sold,
                 SUM(sl.line_total) AS revenue,
                 COUNT(DISTINCT sl.sale_id) AS orders
          FROM sale_lines sl
          JOIN sales s ON s.id = sl.sale_id
          WHERE s.created_at >= ?
          GROUP BY sl.sku_snapshot, sl.name_snapshot, sl.size_snapshot
          ORDER BY qty_sold DESC, revenue DESC
          LIMIT 10`,
    args: [since]
  });

  const salesByChannel = await database.execute({
    sql: `SELECT CASE WHEN payment_method = 'online' THEN 'online' ELSE 'pos' END AS channel,
                 COUNT(*) AS orders,
                 SUM(total) AS revenue
          FROM sales
          WHERE created_at >= ?
          GROUP BY CASE WHEN payment_method = 'online' THEN 'online' ELSE 'pos' END`,
    args: [since]
  });

  const totals = await database.execute({
    sql: `SELECT COUNT(*) AS orders, COALESCE(SUM(total),0) AS revenue,
                 COALESCE(SUM(CASE WHEN payment_method = 'online' THEN total ELSE 0 END),0) AS online_revenue,
                 COALESCE(SUM(CASE WHEN payment_method != 'online' THEN total ELSE 0 END),0) AS pos_revenue
          FROM sales WHERE created_at >= ?`,
    args: [since]
  });

  return {
    ...summary,
    topPurchased: topPurchased.rows.map((row) => ({
      sku: row.sku || '',
      name: row.name || 'Unknown product',
      size: row.size || '',
      qtySold: Number(row.qty_sold) || 0,
      revenue: Number(row.revenue) || 0,
      orders: Number(row.orders) || 0
    })),
    salesByChannel: salesByChannel.rows.map((row) => ({
      channel: row.channel,
      orders: Number(row.orders) || 0,
      revenue: Number(row.revenue) || 0
    })),
    salesTotals: {
      orders: Number(totals.rows[0]?.orders) || 0,
      revenue: Number(totals.rows[0]?.revenue) || 0,
      onlineRevenue: Number(totals.rows[0]?.online_revenue) || 0,
      posRevenue: Number(totals.rows[0]?.pos_revenue) || 0
    }
  };
}

export async function getShopAnalyticsDetails(eventName, days = 14) {
  const name = String(eventName || '').trim();
  if (!isAllowedShopEvent(name)) {
    throw new AppError('Unknown shop event.');
  }
  return {
    eventName: name,
    days: Math.max(1, Math.min(90, Number(days) || 14)),
    rows: await listShopEventsByName(name, days, 300)
  };
}
