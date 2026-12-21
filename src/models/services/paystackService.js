import crypto from 'node:crypto';
import { AppError } from '../errors';

function baseUrl() {
  return (process.env.PAYSTACK_BASE_URL || 'https://api.paystack.co').replace(/\/+$/, '');
}

export function paystackSecret() {
  return String(process.env.PAYSTACK_SECRET_KEY || '').trim();
}

export function paystackConfigured() {
  return Boolean(paystackSecret());
}

// Only the key prefix is exposed so Admin can show whether the shop is using
// Paystack test or live payments. The secret key itself never leaves the server.
export function paystackMode() {
  const secret = paystackSecret();
  if (!secret) return null;
  return secret.startsWith('sk_live_') ? 'live' : 'test';
}

async function paystackRequest(path, options = {}) {
  const secret = paystackSecret();
  if (!secret) {
    throw new AppError(
      'Online payments are not configured yet. Add PAYSTACK_SECRET_KEY on the server.',
      'PAYMENTS_NOT_CONFIGURED'
    );
  }

  const controller = new AbortController();
  const timeoutMs = Number(process.env.PAYSTACK_TIMEOUT_MS) || 15000;
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  let response;
  try {
    response = await fetch(`${baseUrl()}${path}`, {
      ...options,
      cache: 'no-store',
      signal: controller.signal,
      headers: {
        Authorization: `Bearer ${secret}`,
        'Content-Type': 'application/json',
        ...(options.headers || {})
      }
    });
  } catch (failure) {
    const aborted = failure?.name === 'AbortError';
    console.error('[paystack] network error', { aborted, message: failure?.message });
    throw new AppError(
      aborted ? 'Secure payment is taking longer than expected. Please try again.' : 'We could not connect to secure payment. Please try again.',
      'PAYSTACK_UNREACHABLE'
    );
  } finally {
    clearTimeout(timer);
  }

  const body = await response.json().catch(() => ({}));
  if (!response.ok || body.status === false) {
    console.error('[paystack] API request failed', { status: response.status, message: body.message || null });
    throw new AppError('We could not start secure payment. Please try again or contact Sneakwise.', 'PAYMENT_START_FAILED', { status: response.status });
  }
  return body.data ?? body;
}

export async function initializePaystackTransaction({
  email,
  amount,
  currency = 'GHS',
  reference,
  callbackUrl,
  metadata
}) {
  return paystackRequest('/transaction/initialize', {
    method: 'POST',
    body: JSON.stringify({
      email,
      amount,
      currency,
      reference,
      callback_url: callbackUrl,
      metadata
    })
  });
}

export async function verifyPaystackTransaction(reference) {
  return paystackRequest(`/transaction/verify/${encodeURIComponent(reference)}`);
}

export function paystackSignature(rawBody) {
  return crypto.createHmac('sha512', paystackSecret()).update(rawBody).digest('hex');
}

export function isValidPaystackSignature(rawBody, signature) {
  const secret = paystackSecret();
  if (!secret || !signature) return false;
  const expected = Buffer.from(paystackSignature(rawBody));
  const provided = Buffer.from(String(signature));
  return expected.length === provided.length && crypto.timingSafeEqual(expected, provided);
}

function safeHexEqual(expectedHex, suppliedHex) {
  const supplied = String(suppliedHex || '').trim().toLowerCase();
  if (!/^[a-f0-9]{128}$/.test(supplied)) return false;
  const expected = Buffer.from(expectedHex, 'hex');
  const actual = Buffer.from(supplied, 'hex');
  return expected.length === actual.length && crypto.timingSafeEqual(expected, actual);
}

// Paystack's newer signing secret uses a timestamped Paystack-Signature header.
// Keep the legacy secret-key signature active during dashboard migration.
export function isValidPaystackWebhookSignature(rawBody, { paystackSignature, legacySignature } = {}) {
  const webhookSecret = String(process.env.PAYSTACK_WEBHOOK_SIGNING_SECRET || '').trim();
  const header = String(paystackSignature || '').trim();
  if (webhookSecret && header) {
    const fields = header.split(',').map((part) => part.trim());
    const timestampField = fields.find((part) => part.startsWith('t='));
    const timestamp = Number(timestampField?.slice(2));
    const now = Math.floor(Date.now() / 1000);
    if (!Number.isInteger(timestamp) || Math.abs(now - timestamp) > 300) return false;
    const signatures = fields
      .filter((part) => part.startsWith('v1='))
      .map((part) => part.slice(3).split(':').at(-1))
      .filter(Boolean);
    const expected = crypto.createHmac('sha512', webhookSecret).update(`${timestamp}.${rawBody}`).digest();
    if (signatures.some((signature) => safeHexEqual(expected.toString('hex'), signature))) return true;
  }
  return isValidPaystackSignature(rawBody, legacySignature);
}
