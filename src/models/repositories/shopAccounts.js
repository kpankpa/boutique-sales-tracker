import { database } from '../database';

export async function findShopAccountByPhone(phone) {
  const result = await database.execute({
    sql: `SELECT id, name, phone, email, pin_hash, default_address, customer_id, created_at, updated_at
          FROM shop_accounts WHERE phone = ? LIMIT 1`,
    args: [phone]
  });
  return result.rows[0] ?? null;
}

export async function findShopAccountById(id) {
  const result = await database.execute({
    sql: `SELECT id, name, phone, email, default_address, customer_id, created_at, updated_at
          FROM shop_accounts WHERE id = ? LIMIT 1`,
    args: [id]
  });
  return result.rows[0] ?? null;
}

export async function createShopAccount({ name, phone, email, pinHash, defaultAddress, customerId }) {
  const result = await database.execute({
    sql: `INSERT INTO shop_accounts (name, phone, email, pin_hash, default_address, customer_id)
          VALUES (?, ?, ?, ?, ?, ?)`,
    args: [name, phone, email || null, pinHash, defaultAddress || null, customerId || null]
  });
  return Number(result.lastInsertRowid);
}

export async function updateShopAccount(id, { name, email, defaultAddress }) {
  await database.execute({
    sql: `UPDATE shop_accounts
          SET name = ?, email = ?, default_address = ?, updated_at = CURRENT_TIMESTAMP
          WHERE id = ?`,
    args: [name, email || null, defaultAddress || null, id]
  });
}

export async function updateShopAccountPin(id, pinHash) {
  await database.execute({
    sql: `UPDATE shop_accounts SET pin_hash = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?`,
    args: [pinHash, id]
  });
}


export async function setShopAccountCustomerId(id, customerId) {
  await database.execute({
    sql: 'UPDATE shop_accounts SET customer_id = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?',
    args: [customerId || null, id]
  });
}
