import { AppError } from '../errors';
import { addShopEvent, isAllowedShopEvent, listShopEventSummary, listShopEventsByName } from '../repositories/shopEvents';
import { database } from '../database';
import { analyticsWindow } from '../analyticsWindow';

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
  const window = analyticsWindow(days);
  const { windowDays, sinceDay } = window;
  const summary = await listShopEventSummary(windowDays, window);

  const topPurchased = await database.execute({
    sql: `SELECT sl.sku_snapshot AS sku,
                 sl.name_snapshot AS name,
                 sl.size_snapshot AS size,
                 SUM(sl.qty) AS qty_sold,
                 SUM(CASE WHEN s.payment_method = 'online' THEN sl.qty ELSE 0 END) AS online_qty,
                 SUM(CASE WHEN s.payment_method = 'online' THEN 0 ELSE sl.qty END) AS pos_qty,
                 SUM(sl.line_total) AS revenue,
                 COUNT(DISTINCT sl.sale_id) AS orders
          FROM sale_lines sl
          JOIN sales s ON s.id = sl.sale_id
          WHERE substr(CAST(s.created_at AS TEXT), 1, 10) >= ?
          GROUP BY sl.sku_snapshot, sl.name_snapshot, sl.size_snapshot
          ORDER BY qty_sold DESC, revenue DESC
          LIMIT 10`,
    args: [sinceDay]
  });

  const salesDaily = await database.execute({
    sql: `SELECT substr(CAST(created_at AS TEXT), 1, 10) AS day,
           CASE WHEN payment_method = 'online' THEN 'online' ELSE 'pos' END AS channel,
           COUNT(*) AS orders,
           COALESCE(SUM(total), 0) AS revenue
    FROM sales
    WHERE substr(CAST(created_at AS TEXT), 1, 10) >= ?
    GROUP BY substr(CAST(created_at AS TEXT), 1, 10),
             CASE WHEN payment_method = 'online' THEN 'online' ELSE 'pos' END
    ORDER BY day ASC, channel ASC`,
    args: [sinceDay]
  });

  const salesByChannel = await database.execute({
    sql: `SELECT CASE WHEN payment_method = 'online' THEN 'online' ELSE 'pos' END AS channel,
                 COUNT(*) AS orders,
                 SUM(total) AS revenue
          FROM sales
          WHERE substr(CAST(created_at AS TEXT), 1, 10) >= ?
          GROUP BY CASE WHEN payment_method = 'online' THEN 'online' ELSE 'pos' END`,
    args: [sinceDay]
  });

  const totals = await database.execute({
    sql: `SELECT COUNT(*) AS orders, COALESCE(SUM(total),0) AS revenue,
                 COALESCE(SUM(CASE WHEN payment_method = 'online' THEN total ELSE 0 END),0) AS online_revenue,
                 COALESCE(SUM(CASE WHEN payment_method = 'online' THEN 0 ELSE total END),0) AS pos_revenue,
                 COALESCE(SUM(CASE WHEN payment_method = 'online' THEN 1 ELSE 0 END),0) AS online_orders,
                 COALESCE(SUM(CASE WHEN payment_method = 'online' THEN 0 ELSE 1 END),0) AS pos_orders
          FROM sales WHERE substr(CAST(created_at AS TEXT), 1, 10) >= ?`,
    args: [sinceDay]
  });

  return {
    ...summary,
    topPurchased: topPurchased.rows.map((row) => ({
      sku: row.sku || '',
      name: row.name || 'Unknown product',
      size: row.size || '',
      qtySold: Number(row.qty_sold) || 0,
      onlineQty: Number(row.online_qty) || 0,
      posQty: Number(row.pos_qty) || 0,
      revenue: Number(row.revenue) || 0,
      orders: Number(row.orders) || 0
    })),
    salesDaily: salesDaily.rows.map((row) => ({
      day: row.day,
      channel: row.channel,
      orders: Number(row.orders) || 0,
      revenue: Number(row.revenue) || 0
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
      posRevenue: Number(totals.rows[0]?.pos_revenue) || 0,
      onlineOrders: Number(totals.rows[0]?.online_orders) || 0,
      posOrders: Number(totals.rows[0]?.pos_orders) || 0
    }
  };
}

export async function getShopAnalyticsDetails(eventName, days = 14) {
  const name = String(eventName || '').trim();
  if (!isAllowedShopEvent(name)) {
    throw new AppError('Unknown shop event.');
  }
  const window = analyticsWindow(days);
  const { windowDays } = window;
  return {
    eventName: name,
    days: windowDays,
    rows: await listShopEventsByName(name, windowDays, 300, window)
  };
}

export async function getShopAnalyticsSalesDetails(days = 14, limit = 100) {
  const { windowDays, sinceDay } = analyticsWindow(days);
  const rowLimit = Math.max(1, Math.min(200, Number(limit) || 100));
  const [result, count] = await Promise.all([
    database.execute({
      sql: `WITH recent_sales AS (
              SELECT id, receipt_no, payment_method, total, created_at
              FROM sales
              WHERE substr(CAST(created_at AS TEXT), 1, 10) >= ?
              ORDER BY created_at DESC, id DESC
              LIMIT ?
            )
            SELECT s.id AS sale_id, s.receipt_no, s.payment_method, s.total, s.created_at,
                   sl.sku_snapshot, sl.name_snapshot, sl.size_snapshot, sl.qty, sl.line_total
            FROM recent_sales s
            LEFT JOIN sale_lines sl ON sl.sale_id = s.id
            ORDER BY s.created_at DESC, s.id DESC, sl.id ASC`,
      args: [sinceDay, rowLimit]
    }),
    database.execute({
      sql: 'SELECT COUNT(*) AS orders FROM sales WHERE substr(CAST(created_at AS TEXT), 1, 10) >= ?',
      args: [sinceDay]
    })
  ]);
  const sales = new Map();
  for (const row of result.rows) {
    const saleId = Number(row.sale_id);
    if (!sales.has(saleId)) {
      sales.set(saleId, {
        saleId,
        receiptNo: row.receipt_no || '',
        channel: row.payment_method === 'online' ? 'online' : 'pos',
        total: Number(row.total) || 0,
        createdAt: row.created_at,
        items: []
      });
    }
    if (row.name_snapshot) {
      sales.get(saleId).items.push({
        name: row.name_snapshot,
        sku: row.sku_snapshot || '',
        size: row.size_snapshot || '',
        qty: Number(row.qty) || 0,
        lineTotal: Number(row.line_total) || 0
      });
    }
  }
  return {
    days: windowDays,
    totalOrders: Number(count.rows[0]?.orders) || 0,
    rows: [...sales.values()]
  };
}
