import crypto from 'node:crypto';
import { cookies } from 'next/headers';
import { AppError } from '../errors';
import { createToken, readToken } from '../security';
import {
  createShopAccount,
  findShopAccountById,
  findShopAccountByPhone,
  setShopAccountCustomerId,
  updateShopAccount
} from '../repositories/shopAccounts';
import { findCustomerByEmail, findCustomerByPhone, insertCustomer, updateCustomer } from '../repositories/customers';

const cookieName = 'sneakwise_shop_account';
const sessionLifetime = 60 * 60 * 24 * 30; // 30 days

function clean(value, max = 120) {
  return String(value ?? '').replace(/\s+/g, ' ').trim().slice(0, max);
}

function normalizePhone(raw) {
  const digits = String(raw ?? '').replace(/\D/g, '').replace(/^00/, '');
  if (!digits) return '';
  if (digits.startsWith('0') && digits.length === 10) return `233${digits.slice(1)}`;
  if (digits.startsWith('233') && digits.length === 12) return digits;
  if (digits.length >= 8 && digits.length <= 15) return digits;
  return '';
}

function normalizeEmail(raw) {
  const email = clean(raw, 160).toLowerCase();
  if (!email) return '';
  const ok = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);
  return ok ? email : '';
}

function hashPin(pin, phone) {
  const salt = String(process.env.SESSION_SECRET || 'sneakwise-dev-secret') + ':' + phone;
  return crypto.scryptSync(String(pin), salt, 64).toString('hex');
}

function verifyPin(pin, phone, expectedHash) {
  if (!expectedHash) return false;
  const actual = Buffer.from(hashPin(pin, phone), 'hex');
  const expected = Buffer.from(String(expectedHash), 'hex');
  if (actual.length !== expected.length) return false;
  return crypto.timingSafeEqual(actual, expected);
}

function assertPin(pin) {
  const value = String(pin ?? '').trim();
  if (!/^\d{4,6}$/.test(value)) {
    throw new AppError('Enter a 4 to 6 digit PIN for your account.', 'INVALID_PIN', 400);
  }
  return value;
}

function publicAccount(row) {
  if (!row) return null;
  return {
    id: Number(row.id),
    name: row.name,
    phone: row.phone,
    email: row.email || '',
    defaultAddress: row.default_address || '',
    customerId: row.customer_id ? Number(row.customer_id) : null
  };
}

async function linkOrCreatePosCustomer({ name, phone, email }) {
  let customer = await findCustomerByPhone(phone);
  if (!customer && email) customer = await findCustomerByEmail(email);
  if (customer) {
    // Keep existing POS record, but fill missing contact details when safe.
    const needsUpdate = (!customer.email && email) || (!customer.phone && phone) || (!customer.name && name);
    if (needsUpdate) {
      try {
        await updateCustomer({
          id: customer.id,
          name: customer.name || name,
          phone: customer.phone || phone,
          email: customer.email || email || null,
          tags: customer.tags ?? null,
          notes: customer.notes ?? null,
          creditLimit: Number(customer.credit_limit) || 0,
          active: 1
        });
      } catch {}
    }
    return Number(customer.id);
  }
  return insertCustomer({
    name,
    phone,
    email: email || null,
    consentAt: new Date().toISOString(),
    notes: 'Created from storefront account signup.'
  });
}

async function setShopAccountSession(account) {
  const jar = await cookies();
  const token = createToken({ shopAccountId: account.id, phone: account.phone }, sessionLifetime);
  jar.set(cookieName, token, {
    httpOnly: true,
    sameSite: 'lax',
    secure: process.env.NODE_ENV === 'production',
    path: '/',
    maxAge: sessionLifetime
  });
}

export async function clearShopAccountSession() {
  const jar = await cookies();
  jar.set(cookieName, '', {
    httpOnly: true,
    sameSite: 'lax',
    secure: process.env.NODE_ENV === 'production',
    path: '/',
    maxAge: 0
  });
}

export async function currentShopAccount() {
  const jar = await cookies();
  const payload = readToken(jar.get(cookieName)?.value);
  const accountId = Number(payload?.shopAccountId);
  if (!Number.isInteger(accountId) || accountId <= 0) return null;
  const account = await findShopAccountById(accountId);
  return publicAccount(account);
}

export async function registerShopAccount(input = {}) {
  const name = clean(input.name, 80);
  const phone = normalizePhone(input.phone);
  const email = normalizeEmail(input.email);
  const defaultAddress = clean(input.defaultAddress, 240);
  const pin = assertPin(input.pin);

  if (name.length < 2) throw new AppError('Enter your full name.', 'INVALID_NAME', 400);
  if (!phone) throw new AppError('Enter a valid phone number.', 'INVALID_PHONE', 400);
  if (input.email && !email) throw new AppError('Enter a valid email address or leave it blank.', 'INVALID_EMAIL', 400);

  const existing = await findShopAccountByPhone(phone);
  if (existing) {
    // If account exists, allow login only via login endpoint (do not leak existence beyond message).
    throw new AppError('An account with this phone number already exists. Please sign in instead.', 'ACCOUNT_EXISTS', 409);
  }

  const customerId = await linkOrCreatePosCustomer({ name, phone, email }).catch(() => null);
  const id = await createShopAccount({
    name,
    phone,
    email,
    pinHash: hashPin(pin, phone),
    defaultAddress,
    customerId
  });
  const account = await findShopAccountById(id);
  // Backfill link for older accounts.
  let linked = account;
  if (account && !account.customer_id) {
    const customerId = await linkOrCreatePosCustomer({ name: account.name, phone: account.phone, email: account.email || '' }).catch(() => null);
    if (customerId) {
      await setShopAccountCustomerId(account.id, customerId).catch(() => {});
      linked = { ...account, customer_id: customerId };
    }
  }
  const pub = publicAccount(linked);
  await setShopAccountSession(pub);
  return pub;
}

export async function loginShopAccount(input = {}) {
  const phone = normalizePhone(input.phone);
  const pin = String(input.pin ?? '').trim();
  if (!phone || !/^\d{4,6}$/.test(pin)) {
    throw new AppError('Enter the phone number and PIN you used to create your account.', 'INVALID_CREDENTIALS', 401);
  }
  const account = await findShopAccountByPhone(phone);
  if (!account || !verifyPin(pin, phone, account.pin_hash)) {
    throw new AppError('The phone number or PIN is incorrect.', 'INVALID_CREDENTIALS', 401);
  }
  const pub = publicAccount(account);
  await setShopAccountSession(pub);
  return pub;
}

export async function updateShopAccountProfile(input = {}) {
  const current = await currentShopAccount();
  if (!current) throw new AppError('Please sign in to your account.', 'AUTH_REQUIRED', 401);
  const name = clean(input.name, 80);
  const email = normalizeEmail(input.email);
  const defaultAddress = clean(input.defaultAddress, 240);
  if (name.length < 2) throw new AppError('Enter your full name.', 'INVALID_NAME', 400);
  if (input.email && !email) throw new AppError('Enter a valid email address or leave it blank.', 'INVALID_EMAIL', 400);
  await updateShopAccount(current.id, { name, email, defaultAddress });
  return (await findShopAccountById(current.id)) ? publicAccount(await findShopAccountById(current.id)) : current;
}
