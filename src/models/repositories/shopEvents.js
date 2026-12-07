import { database } from '../database';
import { analyticsWindow } from '../analyticsWindow';

const ALLOWED_EVENTS = new Set([
  'shop_view',
  'product_open',
  'size_guide_open',
  'add_to_cart',
  'checkout_start',
  'payment_succeeded',
  'support_click',
  // Legacy events stay accepted so any events queued before the Paystack
  // switch can still flush without blocking newer analytics.
  'whatsapp_click',
  'order_copied'
]);

export function isAllowedShopEvent(name) {
  return ALLOWED_EVENTS.has(name);
}

export async function addShopEvent({ eventName, sessionKey, productId, category, meta }, executor = database) {
  await executor.execute({
    sql: `INSERT INTO shop_events (event_name, session_key, product_id, category, meta)
          VALUES (?, ?, ?, ?, ?)`,
    args: [
      eventName,
      sessionKey || null,
      Number.isInteger(productId) && productId > 0 ? productId : null,
      category || null,
      meta ? JSON.stringify(meta) : null
    ]
  });
}

export async function listShopEventSummary(days = 14, window = analyticsWindow(days)) {
  const { windowDays, sinceDay } = window;
  const result = await database.execute({
    sql: `SELECT event_name,
                 COUNT(*) AS events,
                 COUNT(DISTINCT session_key) AS sessions
          FROM shop_events
          WHERE substr(CAST(created_at AS TEXT), 1, 10) >= ?
          GROUP BY event_name
          ORDER BY events DESC`,
    args: [sinceDay]
  });
  const topProducts = await database.execute({
    sql: `SELECT e.product_id, p.name, p.sku, COUNT(*) AS events
          FROM shop_events e
          LEFT JOIN products p ON p.id = e.product_id
          WHERE substr(CAST(e.created_at AS TEXT), 1, 10) >= ?
            AND e.product_id IS NOT NULL
            AND e.event_name IN ('product_open', 'add_to_cart', 'support_click', 'whatsapp_click')
          GROUP BY e.product_id, p.name, p.sku
          ORDER BY events DESC
          LIMIT 10`,
    args: [sinceDay]
  });
  const daily = await database.execute({
    sql: `SELECT substr(CAST(created_at AS TEXT), 1, 10) AS day,
                 event_name,
                 COUNT(*) AS events
          FROM shop_events
          WHERE substr(CAST(created_at AS TEXT), 1, 10) >= ?
          GROUP BY day, event_name
          ORDER BY day DESC, event_name ASC`,
    args: [sinceDay]
  });
  return {
    windowDays,
    since: sinceDay,
    totals: result.rows.map((row) => ({
      eventName: row.event_name,
      events: Number(row.events) || 0,
      sessions: Number(row.sessions) || 0
    })),
    topProducts: topProducts.rows.map((row) => ({
      productId: Number(row.product_id),
      name: row.name || 'Unknown product',
      sku: row.sku || '',
      events: Number(row.events) || 0
    })),
    daily: daily.rows.map((row) => ({
      day: row.day,
      eventName: row.event_name,
      events: Number(row.events) || 0
    }))
  };
}


export async function listShopEventsByName(eventName, days = 14, limit = 200, window = analyticsWindow(days)) {
  const { sinceDay } = window;
  const result = await database.execute({
    sql: `SELECT e.id, e.event_name, e.session_key, e.product_id, e.category, e.meta, e.created_at,
                 p.name AS product_name, p.sku, p.size
          FROM shop_events e
          LEFT JOIN products p ON p.id = e.product_id
          WHERE substr(CAST(e.created_at AS TEXT), 1, 10) >= ? AND e.event_name = ?
          ORDER BY e.id DESC
          LIMIT ?`,
    args: [sinceDay, eventName, Math.max(1, Math.min(500, Number(limit) || 200))]
  });
  return result.rows.map((row) => ({
    id: Number(row.id),
    eventName: row.event_name,
    sessionKey: row.session_key || '',
    productId: row.product_id == null ? null : Number(row.product_id),
    productName: row.product_name || null,
    sku: row.sku || null,
    size: row.size || null,
    category: row.category || null,
    meta: row.meta ? safeJson(row.meta) : null,
    createdAt: row.created_at
  }));
}

function safeJson(value) {
  try { return JSON.parse(value); } catch { return null; }
}
