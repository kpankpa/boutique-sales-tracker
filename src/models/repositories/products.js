import { database } from '../database';
import { barcodeMatchValues } from '../barcode';

const columns = 'id, sku, name, category, size, barcode, image_url, price, cost, active';

export async function listProducts() {
  const result = await database.execute(
    `SELECT ${columns}
     FROM products
     ORDER BY name ASC, category ASC, size ASC, sku ASC`
  );
  return result.rows;
}

// Public storefront projection: no cost, barcode or branch data can escape.
export async function listPublicProducts() {
  const result = await database.execute(
    `SELECT id, sku, name, category, size, image_url, price
     FROM products
     WHERE active = 1
     ORDER BY name ASC, size ASC, sku ASC`
  );
  return result.rows;
}

export async function findProductBySku(sku) {
  const result = await database.execute({
    sql: `SELECT id, sku, name, category, size, barcode, image_url, price, cost
          FROM products
          WHERE sku = ? AND active = 1`,
    args: [sku]
  });
  return result.rows[0] ?? null;
}

export async function findProductByBarcode(barcode) {
  const inputs = Array.isArray(barcode) ? barcode : [barcode];
  const values = [...new Set(inputs.flatMap((value) => barcodeMatchValues(value)))];
  if (!values.length) return null;

  const placeholders = values.map(() => '?').join(', ');
  const result = await database.execute({
    sql: `SELECT id, sku, name, category, size, barcode, image_url, price, cost
          FROM products
          WHERE barcode IN (${placeholders}) AND active = 1`,
    args: values
  });
  return result.rows[0] ?? null;
}

export async function findProductById(id) {
  const result = await database.execute({
    sql: `SELECT ${columns} FROM products WHERE id = ?`,
    args: [id]
  });
  return result.rows[0] ?? null;
}

export async function insertProduct({ sku, name, category = 'other', size = null, barcode = null, imageUrl = null, price, cost }) {
  const result = await database.execute({
    sql: `INSERT INTO products (sku, name, category, size, barcode, image_url, price, cost)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    args: [sku, name, category, size, barcode, imageUrl, price, cost]
  });
  return Number(result.lastInsertRowid);
}

export async function updateProduct({ id, name, category, size, barcode, imageUrl, price, cost, active }) {
  await database.execute({
    sql: `UPDATE products
          SET name = ?, category = ?, size = ?, barcode = ?, image_url = ?, price = ?, cost = ?, active = ?
          WHERE id = ?`,
    args: [name, category, size, barcode, imageUrl, price, cost, active ? 1 : 0, id]
  });
}
