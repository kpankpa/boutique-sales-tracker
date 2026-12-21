import { database } from '../database';
import { barcodeMatchValues } from '../barcode';

const columns = 'id, sku, name, brand, colorway, category, size, barcode, image_url, image_urls, image_positions, price, cost, active, featured';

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
    `SELECT id, sku, name, brand, colorway, category, size, image_url, image_urls, image_positions, price, featured, created_at
     FROM products
     WHERE active = 1
     ORDER BY featured DESC, name ASC, size ASC, sku ASC`
  );
  return result.rows;
}

export async function findProductBySku(sku, executor = database) {
  const result = await executor.execute({
    sql: `SELECT id, sku, name, brand, colorway, category, size, barcode, image_url, image_urls, image_positions, price, cost, featured
          FROM products
          WHERE sku = ? AND active = 1`,
    args: [sku]
  });
  return result.rows[0] ?? null;
}

export async function findProductBySkuAny(sku, executor = database) {
  const result = await executor.execute({
    sql: `SELECT ${columns} FROM products WHERE sku = ?`,
    args: [sku]
  });
  return result.rows[0] ?? null;
}

export async function findProductVariant({ name, brand, category, colorway, size }, executor = database) {
  const result = await executor.execute({
    sql: `SELECT ${columns} FROM products
          WHERE LOWER(TRIM(name)) = LOWER(TRIM(?))
            AND category = ?
            AND (LOWER(TRIM(brand)) = LOWER(TRIM(?)) OR (brand IS NULL AND ? IS NULL))
            AND (LOWER(TRIM(colorway)) = LOWER(TRIM(?)) OR (colorway IS NULL AND ? IS NULL))
            AND (size = ? OR (size IS NULL AND ? IS NULL))
          ORDER BY active DESC, id ASC
          LIMIT 1`,
    args: [name, category, brand, brand, colorway, colorway, size, size]
  });
  return result.rows[0] ?? null;
}

export async function findProductByBarcode(barcode, executor = database) {
  const inputs = Array.isArray(barcode) ? barcode : [barcode];
  const values = [...new Set(inputs.flatMap((value) => barcodeMatchValues(value)))];
  if (!values.length) return null;

  const placeholders = values.map(() => '?').join(', ');
  const result = await executor.execute({
    sql: `SELECT id, sku, name, brand, colorway, category, size, barcode, image_url, image_urls, image_positions, price, cost, featured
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

export async function insertProduct({ sku, name, brand = null, colorway = null, category = 'other', size = null, barcode = null, imageUrl = null, imageUrls = [], imagePositions = [], price, cost, featured = 0 }, executor = database) {
  const result = await executor.execute({
    sql: `INSERT INTO products (sku, name, brand, colorway, category, size, barcode, image_url, image_urls, image_positions, price, cost, featured)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    args: [sku, name, brand, colorway, category, size, barcode, imageUrl || imageUrls[0] || null, JSON.stringify(imageUrls), JSON.stringify(imagePositions), price, cost, featured ? 1 : 0]
  });
  return Number(result.lastInsertRowid);
}

export async function updateProduct({ id, name, brand, colorway, category, size, barcode, imageUrl, imageUrls = [], imagePositions = [], price, cost, active, featured }, executor = database) {
  await executor.execute({
    sql: `UPDATE products
          SET name = ?, brand = ?, colorway = ?, category = ?, size = ?, barcode = ?, image_url = ?, image_urls = ?, image_positions = ?, price = ?, cost = ?, active = ?, featured = ?
          WHERE id = ?`,
    args: [name, brand, colorway, category, size, barcode, imageUrl || imageUrls[0] || null, JSON.stringify(imageUrls), JSON.stringify(imagePositions), price, cost, active ? 1 : 0, featured ? 1 : 0, id]
  });
}

export async function updateColorwayImages({ name, brand, category, colorway, imageUrl, imageUrls = [], imagePositions = [] }, executor = database) {
  await executor.execute({
    sql: `UPDATE products
          SET image_url = ?, image_urls = ?, image_positions = ?
          WHERE name = ? AND category = ?
            AND (brand = ? OR (brand IS NULL AND ? IS NULL))
            AND (colorway = ? OR (colorway IS NULL AND ? IS NULL))`,
    args: [imageUrl || imageUrls[0] || null, JSON.stringify(imageUrls), JSON.stringify(imagePositions), name, category, brand, brand, colorway, colorway]
  });
}

export async function updateStyleIdentity({ oldName, oldBrand, oldCategory, name, brand, category }, executor = database) {
  await executor.execute({
    sql: `UPDATE products
          SET name = ?, brand = ?, category = ?
          WHERE name = ? AND category = ?
            AND (brand = ? OR (brand IS NULL AND ? IS NULL))`,
    args: [name, brand, category, oldName, oldCategory, oldBrand, oldBrand]
  });
}

export async function findProductInColorway({ name, brand, category, colorway }, executor = database) {
  const result = await executor.execute({
    sql: `SELECT id, colorway FROM products
          WHERE LOWER(TRIM(name)) = LOWER(TRIM(?)) AND category = ?
            AND (LOWER(TRIM(brand)) = LOWER(TRIM(?)) OR (brand IS NULL AND ? IS NULL))
            AND LOWER(TRIM(colorway)) = LOWER(TRIM(?))
          LIMIT 1`,
    args: [name, category, brand, brand, colorway]
  });
  return result.rows[0] ?? null;
}

export async function updateColorwayName({ name, brand, category, oldColorway, colorway }, executor = database) {
  await executor.execute({
    sql: `UPDATE products SET colorway = ?
          WHERE LOWER(TRIM(name)) = LOWER(TRIM(?)) AND category = ?
            AND (LOWER(TRIM(brand)) = LOWER(TRIM(?)) OR (brand IS NULL AND ? IS NULL))
            AND (LOWER(TRIM(colorway)) = LOWER(TRIM(?)) OR (colorway IS NULL AND ? IS NULL))`,
    args: [colorway, name, category, brand, brand, oldColorway, oldColorway]
  });
}
