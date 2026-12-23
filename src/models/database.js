import { createClient } from '@libsql/client';
import pg from 'pg';
import fs from 'node:fs';
import path from 'node:path';

const databaseUrl = process.env.DATABASE_URL || 'file:data/pos.db';
const authToken = process.env.DATABASE_AUTH_TOKEN || undefined;

// PostgreSQL (e.g. Neon) for hosted deployments; libSQL/SQLite for local files.
export const isPostgres = /^postgres(ql)?:\/\//i.test(databaseUrl);
export const dialect = isPostgres ? 'postgres' : 'sqlite';

if (!isPostgres && databaseUrl.startsWith('file:')) {
  const filePath = databaseUrl.slice(5).replace(/^\.\//, '');
  const directory = path.dirname(filePath);
  if (directory && directory !== '.' && !fs.existsSync(directory)) {
    fs.mkdirSync(directory, { recursive: true });
  }
}

// --- PostgreSQL adapter -----------------------------------------------------
// Emulates the libSQL executor interface ({ rows, lastInsertRowid }, batch)
// so repositories can stay dialect-agnostic.

function convertPlaceholders(sql) {
  let index = 0;
  let inString = false;
  let out = '';
  for (const ch of sql) {
    if (ch === "'") {
      inString = !inString;
      out += ch;
    } else if (ch === '?' && !inString) {
      index += 1;
      out += `$${index}`;
    } else {
      out += ch;
    }
  }
  return out;
}

function formatUtc(date) {
  return date.toISOString().slice(0, 19).replace('T', ' ');
}

function normalizeRow(row) {
  const out = {};
  for (const [key, value] of Object.entries(row)) {
    // Match SQLite's CURRENT_TIMESTAMP text format so dates behave the same.
    out[key] = value instanceof Date ? formatUtc(value) : value;
  }
  return out;
}

function prepareSql(sql) {
  let text = convertPlaceholders(sql);
  if (/^\s*INSERT\b/i.test(text) && !/\bRETURNING\b/i.test(text)) {
    text += ' RETURNING *';
  }
  return text;
}

function makePgExecutor(queryable, pool) {
  const executor = {
    async execute(statement) {
      const { sql, args = [] } = typeof statement === 'string' ? { sql: statement } : statement;
      const result = await queryable.query(prepareSql(sql), args);
      const rows = result.rows.map(normalizeRow);
      return {
        rows,
        rowsAffected: result.rowCount ?? 0,
        lastInsertRowid: rows[0]?.id ?? null
      };
    },
    async batch(statements) {
      if (queryable === pool) {
        const client = await pool.connect();
        try {
          await client.query('BEGIN');
          const results = [];
          for (const statement of statements) {
            results.push(await makePgExecutor(client, pool).execute(statement));
          }
          await client.query('COMMIT');
          return results;
        } catch (error) {
          await client.query('ROLLBACK').catch(() => {});
          throw error;
        } finally {
          client.release();
        }
      }
      const results = [];
      for (const statement of statements) {
        results.push(await executor.execute(statement));
      }
      return results;
    }
  };
  return executor;
}

let pool = null;
let database;

if (isPostgres) {
  // COUNT(*) and other int8 results arrive as strings by default; ids/counts
  // here are always small enough to be safe numbers.
  pg.types.setTypeParser(20, (value) => Number(value));
  pool = new pg.Pool({
    connectionString: databaseUrl,
    max: 5,
    idleTimeoutMillis: 30000,
    connectionTimeoutMillis: 15000
  });
  // Pooled clients can be reset by Neon between requests. Without a listener
  // that idle-client error becomes an uncaught exception and kills the server.
  pool.on('error', (error) => console.error('[database] idle PostgreSQL client error', error));
  database = makePgExecutor(pool, pool);
} else {
  database = createClient({ url: databaseUrl, authToken });
}

export { database };

// --- Dialect helpers --------------------------------------------------------

export function likeOperator() {
  return isPostgres ? 'ILIKE' : 'LIKE';
}

export function todayClause(column) {
  return isPostgres
    ? `(${column} AT TIME ZONE 'UTC')::date = (NOW() AT TIME ZONE 'UTC')::date`
    : `date(${column}) = date('now')`;
}

export function olderThanOneDayClause(column) {
  return isPostgres
    ? `${column} < NOW() - INTERVAL '1 day'`
    : `${column} < datetime('now', '-1 day')`;
}

export function insertIgnoreSql(table, columns, placeholders, conflictTarget) {
  return isPostgres
    ? `INSERT INTO ${table} (${columns}) VALUES (${placeholders}) ON CONFLICT (${conflictTarget}) DO NOTHING`
    : `INSERT OR IGNORE INTO ${table} (${columns}) VALUES (${placeholders})`;
}

function isDuplicateColumn(error) {
  return String(error.message).includes('duplicate column') || error.code === '42701';
}

// --- Schema -----------------------------------------------------------------

const schema = [
  `CREATE TABLE IF NOT EXISTS settings (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS branches (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    code TEXT NOT NULL UNIQUE,
    active INTEGER NOT NULL DEFAULT 1
  )`,
  `CREATE TABLE IF NOT EXISTS users (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    username TEXT NOT NULL UNIQUE,
    password_hash TEXT NOT NULL,
    role TEXT NOT NULL CHECK (role IN ('admin', 'cashier')),
    branch_id INTEGER,
    pin_hash TEXT,
    active INTEGER NOT NULL DEFAULT 1,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (branch_id) REFERENCES branches(id)
  )`,
  `CREATE TABLE IF NOT EXISTS categories (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    size_label TEXT NOT NULL DEFAULT 'Size',
    sizes_json TEXT NOT NULL DEFAULT '[]',
    active INTEGER NOT NULL DEFAULT 1,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  )`,
  `CREATE TABLE IF NOT EXISTS products (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    sku TEXT NOT NULL UNIQUE,
    name TEXT NOT NULL,
    brand TEXT,
    colorway TEXT,
    category TEXT NOT NULL DEFAULT 'other',
    size TEXT,
    barcode TEXT,
    image_url TEXT,
    price REAL NOT NULL,
    cost REAL NOT NULL DEFAULT 0,
    active INTEGER NOT NULL DEFAULT 1,
    featured INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  )`,
  `CREATE TABLE IF NOT EXISTS stock (
    branch_id INTEGER NOT NULL,
    product_id INTEGER NOT NULL,
    qty REAL NOT NULL DEFAULT 0,
    low_at REAL NOT NULL DEFAULT 5,
    PRIMARY KEY (branch_id, product_id),
    FOREIGN KEY (branch_id) REFERENCES branches(id),
    FOREIGN KEY (product_id) REFERENCES products(id)
  )`,
  `CREATE TABLE IF NOT EXISTS stock_movements (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    branch_id INTEGER NOT NULL,
    product_id INTEGER NOT NULL,
    delta REAL NOT NULL,
    reason TEXT NOT NULL,
    reference TEXT,
    user_id INTEGER,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (branch_id) REFERENCES branches(id),
    FOREIGN KEY (product_id) REFERENCES products(id),
    FOREIGN KEY (user_id) REFERENCES users(id)
  )`,
  `CREATE TABLE IF NOT EXISTS stock_counts (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    branch_id INTEGER NOT NULL,
    status TEXT NOT NULL DEFAULT 'open',
    counted_by INTEGER,
    counted_at TEXT,
    reconciled_by INTEGER,
    reconciled_at TEXT,
    note TEXT,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (branch_id) REFERENCES branches(id),
    FOREIGN KEY (counted_by) REFERENCES users(id),
    FOREIGN KEY (reconciled_by) REFERENCES users(id)
  )`,
  `CREATE TABLE IF NOT EXISTS stock_count_lines (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    count_id INTEGER NOT NULL,
    product_id INTEGER NOT NULL,
    counted_qty REAL NOT NULL DEFAULT 0,
    system_qty REAL NOT NULL DEFAULT 0,
    variance REAL NOT NULL DEFAULT 0,
    reconciled INTEGER NOT NULL DEFAULT 0,
    FOREIGN KEY (count_id) REFERENCES stock_counts(id) ON DELETE CASCADE,
    FOREIGN KEY (product_id) REFERENCES products(id)
  )`,
  `CREATE TABLE IF NOT EXISTS customers (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    phone TEXT,
    email TEXT,
    tags TEXT,
    notes TEXT,
    consent_at TEXT,
    credit_limit REAL NOT NULL DEFAULT 0,
    active INTEGER NOT NULL DEFAULT 1,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  )`,
  `CREATE TABLE IF NOT EXISTS sales (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    receipt_no TEXT NOT NULL UNIQUE,
    branch_id INTEGER NOT NULL,
    user_id INTEGER NOT NULL,
    customer_id INTEGER,
    payment_method TEXT NOT NULL,
    subtotal REAL NOT NULL,
    discount REAL NOT NULL DEFAULT 0,
    total REAL NOT NULL,
    status TEXT NOT NULL DEFAULT 'completed',
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    client_ref TEXT,
    transaction_ref TEXT,
    FOREIGN KEY (branch_id) REFERENCES branches(id),
    FOREIGN KEY (user_id) REFERENCES users(id),
    FOREIGN KEY (customer_id) REFERENCES customers(id)
  )`,
  `CREATE TABLE IF NOT EXISTS sale_lines (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    sale_id INTEGER NOT NULL,
    product_id INTEGER NOT NULL,
    sku_snapshot TEXT NOT NULL,
    name_snapshot TEXT NOT NULL,
    size_snapshot TEXT,
    qty REAL NOT NULL,
    unit_price REAL NOT NULL,
    line_total REAL NOT NULL,
    FOREIGN KEY (sale_id) REFERENCES sales(id),
    FOREIGN KEY (product_id) REFERENCES products(id)
  )`,
  `CREATE TABLE IF NOT EXISTS credit_payments (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    customer_id INTEGER NOT NULL,
    sale_id INTEGER,
    amount REAL NOT NULL,
    paid_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (customer_id) REFERENCES customers(id),
    FOREIGN KEY (sale_id) REFERENCES sales(id)
  )`,
  `CREATE TABLE IF NOT EXISTS notification_outbox (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    event_type TEXT NOT NULL,
    entity_id INTEGER,
    payload TEXT,
    status TEXT NOT NULL DEFAULT 'pending',
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    sent_at TEXT
  )`,
  `CREATE TABLE IF NOT EXISTS audit_log (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER,
    action TEXT NOT NULL,
    entity TEXT,
    entity_id INTEGER,
    meta TEXT,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  )`,
  `CREATE TABLE IF NOT EXISTS login_attempts (
    key TEXT PRIMARY KEY,
    failures INTEGER NOT NULL DEFAULT 0,
    locked_until TEXT,
    updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  )`,
  `CREATE TABLE IF NOT EXISTS shop_accounts (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    phone TEXT NOT NULL UNIQUE,
    email TEXT,
    pin_hash TEXT NOT NULL,
    default_address TEXT,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  )`,
  `CREATE TABLE IF NOT EXISTS shop_account_sessions (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    account_id INTEGER NOT NULL REFERENCES shop_accounts(id),
    token_hash TEXT NOT NULL UNIQUE,
    expires_at TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  )`,
  `CREATE TABLE IF NOT EXISTS shop_events (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    event_name TEXT NOT NULL,
    session_key TEXT,
    product_id INTEGER,
    category TEXT,
    meta TEXT,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  )`,
  `CREATE TABLE IF NOT EXISTS online_orders (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    reference TEXT NOT NULL UNIQUE,
    status TEXT NOT NULL DEFAULT 'pending',
    branch_id INTEGER NOT NULL,
    customer_id INTEGER,
    customer_name TEXT NOT NULL,
    customer_phone TEXT NOT NULL,
    customer_email TEXT NOT NULL,
    delivery_option TEXT NOT NULL,
    delivery_address TEXT,
    delivery_fee REAL NOT NULL DEFAULT 0,
    note TEXT,
    subtotal REAL NOT NULL,
    total REAL NOT NULL,
    currency TEXT NOT NULL DEFAULT 'GHS',
    payment_channel TEXT,
    payment_reference TEXT,
    idempotency_key TEXT,
    checkout_fingerprint TEXT,
    authorization_url TEXT,
    paid_at TEXT,
    fulfilment_lock_at TEXT,
    sale_id INTEGER,
    receipt_no TEXT,
    fulfilment_error TEXT,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (branch_id) REFERENCES branches(id),
    FOREIGN KEY (customer_id) REFERENCES customers(id),
    FOREIGN KEY (sale_id) REFERENCES sales(id)
  )`,
  `CREATE TABLE IF NOT EXISTS online_order_lines (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    order_id INTEGER NOT NULL,
    product_id INTEGER NOT NULL,
    sku_snapshot TEXT NOT NULL,
    name_snapshot TEXT NOT NULL,
    size_snapshot TEXT,
    qty REAL NOT NULL,
    unit_price REAL NOT NULL,
    line_total REAL NOT NULL,
    FOREIGN KEY (order_id) REFERENCES online_orders(id),
    FOREIGN KEY (product_id) REFERENCES products(id)
  )`,
  `CREATE INDEX IF NOT EXISTS idx_sales_branch_date ON sales(branch_id, created_at)`,
  `CREATE INDEX IF NOT EXISTS idx_sales_customer ON sales(customer_id)`,
  `CREATE INDEX IF NOT EXISTS idx_sale_lines_sale ON sale_lines(sale_id)`,
  `CREATE INDEX IF NOT EXISTS idx_outbox_status ON notification_outbox(status)`,
  `CREATE INDEX IF NOT EXISTS idx_shop_events_name_date ON shop_events(event_name, created_at)`,
  `CREATE INDEX IF NOT EXISTS idx_online_orders_status_date ON online_orders(status, created_at)`,
  `CREATE INDEX IF NOT EXISTS idx_online_order_lines_order ON online_order_lines(order_id)`
];

function toPostgresDdl(statement) {
  return statement
    .replace(/INTEGER PRIMARY KEY AUTOINCREMENT/g, 'INTEGER GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY')
    .replace(/\bREAL\b/g, 'DOUBLE PRECISION')
    .replace(/TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP/g, 'TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP');
}

export async function createSchema() {
  for (const statement of schema) {
    await database.execute(isPostgres ? toPostgresDdl(statement) : statement);
  }

  // Older databases need the client reference, payment transaction and
  // delivery fee columns.
  for (const column of ['client_ref', 'transaction_ref']) {
    try {
      await database.execute(`ALTER TABLE sales ADD COLUMN ${column} TEXT`);
    } catch (error) {
      if (!isDuplicateColumn(error)) throw error;
    }
  }
  try {
    await database.execute(
      `ALTER TABLE sales ADD COLUMN delivery_fee ${isPostgres ? 'DOUBLE PRECISION' : 'REAL'} NOT NULL DEFAULT 0`
    );
  } catch (error) {
    if (!isDuplicateColumn(error)) throw error;
  }

  // Online orders collect a delivery address for courier orders. Pickup orders
  // may leave it empty, so the migration stays nullable.
  try {
    await database.execute('ALTER TABLE online_orders ADD COLUMN delivery_address TEXT');
  } catch (error) {
    if (!isDuplicateColumn(error)) throw error;
  }

  try {
    await database.execute("ALTER TABLE online_orders ADD COLUMN delivery_fee_status TEXT NOT NULL DEFAULT 'fixed'");
  } catch (error) {
    if (!isDuplicateColumn(error)) throw error;
  }

  try {
    await database.execute('ALTER TABLE online_orders ADD COLUMN fulfilment_lock_at TEXT');
  } catch (error) {
    if (!isDuplicateColumn(error)) throw error;
  }

  for (const column of ['idempotency_key', 'checkout_fingerprint', 'authorization_url']) {
    try {
      await database.execute(`ALTER TABLE online_orders ADD COLUMN ${column} TEXT`);
    } catch (error) {
      if (!isDuplicateColumn(error)) throw error;
    }
  }

  await database.execute(
    'CREATE UNIQUE INDEX IF NOT EXISTS idx_online_orders_idempotency ON online_orders(idempotency_key) WHERE idempotency_key IS NOT NULL'
  );

  try {
    await database.execute('ALTER TABLE shop_accounts ADD COLUMN customer_id INTEGER');
  } catch (error) {
    if (!isDuplicateColumn(error)) throw error;
  }

  for (const spec of [
    { table: 'notification_outbox', column: 'attempts', type: isPostgres ? 'INTEGER NOT NULL DEFAULT 0' : 'INTEGER NOT NULL DEFAULT 0' },
    { table: 'notification_outbox', column: 'last_error', type: 'TEXT' },
    { table: 'notification_outbox', column: 'channel', type: 'TEXT' },
    { table: 'notification_outbox', column: 'recipient', type: 'TEXT' }
  ]) {
    try {
      await database.execute(`ALTER TABLE ${spec.table} ADD COLUMN ${spec.column} ${spec.type}`);
    } catch (error) {
      if (!isDuplicateColumn(error)) throw error;
    }
  }

  await database.execute(
    'CREATE UNIQUE INDEX IF NOT EXISTS idx_sales_client_ref ON sales(client_ref)'
  );

  for (const statement of [
    "ALTER TABLE products ADD COLUMN category TEXT NOT NULL DEFAULT 'other'",
    'ALTER TABLE products ADD COLUMN brand TEXT',
    'ALTER TABLE products ADD COLUMN colorway TEXT',
    'ALTER TABLE products ADD COLUMN size TEXT',
    'ALTER TABLE products ADD COLUMN barcode TEXT',
    'ALTER TABLE products ADD COLUMN image_url TEXT',
    'ALTER TABLE products ADD COLUMN image_urls TEXT',
    'ALTER TABLE products ADD COLUMN image_positions TEXT',
    'ALTER TABLE sale_lines ADD COLUMN size_snapshot TEXT'
  ]) {
    try {
      await database.execute(statement);
    } catch (error) {
      if (!isDuplicateColumn(error)) throw error;
    }
  }

  // One barcode per item; items without a barcode are unconstrained.
  await database.execute(
    'CREATE UNIQUE INDEX IF NOT EXISTS idx_products_barcode ON products(barcode) WHERE barcode IS NOT NULL'
  );

  // Featured flag for storefront badge + featured-picks section.
  try {
    await database.execute('ALTER TABLE products ADD COLUMN featured INTEGER NOT NULL DEFAULT 0');
  } catch (error) {
    if (!isDuplicateColumn(error)) throw error;
  }

  // style_code groups colourways and sizes of the same shoe model together.
  try {
    await database.execute("ALTER TABLE products ADD COLUMN style_code TEXT");
  } catch (error) {
    if (!isDuplicateColumn(error)) throw error;
  }

  // Backfill legacy rows so stock-by-style grouping doesn't collapse NULLs into one bucket.
  await database.execute(`
    UPDATE products
    SET style_code = LOWER(TRIM(COALESCE(brand, ''))) || '|' || LOWER(TRIM(name))
    WHERE style_code IS NULL OR TRIM(style_code) = ''
  `);

  // Required for ON CONFLICT(count_id, product_id) used by stock count line upserts.
  await database.execute(
    'CREATE UNIQUE INDEX IF NOT EXISTS idx_stock_count_lines_count_product ON stock_count_lines(count_id, product_id)'
  );

  // Sneakwise sells sneakers and slides. "Other" stays in the POS for odd
  // footwear lines but is never published to the storefront.
  const sneakerSizes = JSON.stringify(['36', '37', '38', '39', '40', '41', '42', '43', '44', '45', '46', '47']);
  const defaultCategories = [
    ['shoes', 'Sneakers', 'EU size', sneakerSizes],
    ['slides', 'Slides & sandals', 'EU size', sneakerSizes],
    ['other', 'Sneaker extras', 'Size', '[]']
  ];
  for (const [id, name, sizeLabel, sizesJson] of defaultCategories) {
    await database.execute({
      sql: insertIgnoreSql('categories', 'id, name, size_label, sizes_json', '?, ?, ?, ?', 'id'),
      args: [id, name, sizeLabel, sizesJson]
    });
  }

  // Existing installs keep their category IDs (and therefore their products),
  // but untouched generic labels become sneaker-boutique labels.
  for (const [id, oldName, name, sizeLabel, sizesJson] of [
    ['shoes', 'Shoes', 'Sneakers', 'EU size', sneakerSizes],
    ['slides', 'Slides / sandals', 'Slides & sandals', 'EU size', sneakerSizes],
    ['other', 'Other', 'Sneaker extras', 'Size', '[]']
  ]) {
    await database.execute({
      sql: 'UPDATE categories SET name = ?, size_label = ?, sizes_json = ? WHERE id = ? AND name = ?',
      args: [name, sizeLabel, sizesJson, id, oldName]
    });
  }

  // Receipts and the POS header should carry the Sneakwise name. Leave a
  // deliberately customised company name alone.
  const company = await database.execute({
    sql: "SELECT value FROM settings WHERE key = 'company_name'",
    args: []
  });
  const companyName = String(company.rows[0]?.value ?? '').trim();
  if (!companyName || ['Slawn POS', 'Ama Boutique', "Ama's Boutique"].includes(companyName)) {
    await database.execute({
      sql: `INSERT INTO settings (key, value) VALUES ('company_name', 'Sneakwise')
            ON CONFLICT(key) DO UPDATE SET value = excluded.value`,
      args: []
    });
  }

  // Remove the generic sample catalogue once. Sale records are kept; their
  // line items for these sample SKUs go with the products.
  const demoFlag = await database.execute({
    sql: "SELECT value FROM settings WHERE key = 'sample_products_removed'",
    args: []
  });
  if (!demoFlag.rows[0]) {
    for (const sku of [
      'DS-ANK-BLK-M', 'DS-ANK-BLK-L', 'DS-ANK-RED-L',
      'HB-014-WHT', 'SC-022-GLD', 'SH-NVY-39', 'SH-NVY-40'
    ]) {
      await database.execute({
        sql: 'DELETE FROM sale_lines WHERE product_id IN (SELECT id FROM products WHERE sku = ?)',
        args: [sku]
      });
      await database.execute({
        sql: 'DELETE FROM stock WHERE product_id IN (SELECT id FROM products WHERE sku = ?)',
        args: [sku]
      });
      await database.execute({ sql: 'DELETE FROM products WHERE sku = ?', args: [sku] });
    }
    await database.execute({
      sql: `INSERT INTO settings (key, value) VALUES ('sample_products_removed', '1')
            ON CONFLICT(key) DO UPDATE SET value = excluded.value`,
      args: []
    });
  }

  // One-time cleanup of legacy seeded catalogue noise. Sneaker pairs stay;
  // dresses, bags, belts, old sandals and QA items leave with their stock and
  // sale lines. The flag stops this from touching later owner-created data.
  const legacyFlag = await database.execute({
    sql: "SELECT value FROM settings WHERE key = 'non_footwear_seed_removed'",
    args: []
  });
  if (!legacyFlag.rows[0]) {
    const legacyProducts = `
      category IN ('clothing', 'trousers', 'accessories')
      OR category LIKE 'bags-%'
      OR sku LIKE 'DS-%'
      OR sku LIKE 'BAG-%'
      OR sku LIKE 'SCAN-%'
      OR sku LIKE 'TXREF-%'
      OR sku LIKE 'TEST-%'
      OR sku LIKE 'IMG-%'
      OR sku LIKE 'IMGD-%'
      OR sku LIKE 'HB-%'
      OR sku LIKE 'SC-%'
      OR sku LIKE 'SH-%'
      OR LOWER(name) LIKE '%dress%'
      OR LOWER(name) LIKE '%shirt%'
      OR LOWER(name) LIKE '%belt%'
      OR LOWER(name) LIKE '%bag%'
      OR LOWER(name) LIKE '%sandal%'
    `;
    await database.execute(
      `DELETE FROM sale_lines WHERE product_id IN (SELECT id FROM products WHERE ${legacyProducts})`
    );
    await database.execute(
      `DELETE FROM stock WHERE product_id IN (SELECT id FROM products WHERE ${legacyProducts})`
    );
    await database.execute(
      `DELETE FROM shop_events WHERE product_id IN (SELECT id FROM products WHERE ${legacyProducts})`
    );
    await database.execute(`DELETE FROM products WHERE ${legacyProducts}`);
    await database.execute(`DELETE FROM categories
      WHERE id IN ('clothing', 'trousers', 'accessories')
         OR id LIKE 'bags-%'
         OR LOWER(name) LIKE '%apparel%'
         OR LOWER(name) LIKE '%bottom%'
         OR LOWER(name) LIKE '%accessor%'
         OR LOWER(name) LIKE '%bag%'`);
    await database.execute({
      sql: `INSERT INTO settings (key, value) VALUES ('non_footwear_seed_removed', '1')
            ON CONFLICT(key) DO UPDATE SET value = excluded.value`,
      args: []
    });
  }
}

let schemaReady;

export function ensureSchema() {
  if (!schemaReady) {
    schemaReady = createSchema().catch((error) => {
      schemaReady = undefined;
      throw error;
    });
  }
  return schemaReady;
}

export async function withTransaction(work) {
  if (isPostgres) {
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const result = await work(makePgExecutor(client, pool));
      await client.query('COMMIT');
      return result;
    } catch (error) {
      await client.query('ROLLBACK').catch(() => {});
      throw error;
    } finally {
      client.release();
    }
  }

  const transaction = await database.transaction('write');
  try {
    const result = await work(transaction);
    await transaction.commit();
    return result;
  } catch (error) {
    await transaction.rollback().catch(() => {});
    throw error;
  } finally {
    transaction.close();
  }
}
