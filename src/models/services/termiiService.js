import { AppError } from '../errors';

const DEFAULT_BASE_URL = 'https://v3.api.termii.com';
const REQUEST_TIMEOUT_MS = 10000;

function clean(value) {
  return String(value ?? '').trim();
}

function baseUrl() {
  return clean(process.env.TERMII_BASE_URL || DEFAULT_BASE_URL).replace(/\/+$/, '');
}

export function termiiConfigured() {
  return Boolean(clean(process.env.TERMII_API_KEY) && clean(process.env.TERMII_SENDER_ID));
}

export function ownerNotificationConfig() {
  const channel = clean(process.env.OWNER_NOTIFY_CHANNEL || '').toLowerCase();
  return {
    number: clean(process.env.OWNER_NOTIFY_NUMBER),
    channel: ['whatsapp', 'sms', 'both', 'email', 'all', ''].includes(channel) ? (channel || 'whatsapp') : 'whatsapp',
    explicitChannel: Boolean(channel),
    enabled: clean(process.env.OWNER_NOTIFICATIONS_ENABLED || '1') !== '0'
  };
}

export function normalizePhoneNumber(raw) {
  const value = clean(raw);
  if (!value) return '';
  let digits = value.replace(/[^\d+]/g, '');
  if (digits.startsWith('+')) digits = digits.slice(1);
  digits = digits.replace(/^00/, '');
  if (!digits) return '';
  // Ghana local number: 0XXXXXXXXX -> 233XXXXXXXXX
  if (digits.startsWith('0') && digits.length === 10) return `233${digits.slice(1)}`;
  // Already has country code (best effort).
  if (digits.length >= 8 && digits.length <= 15) return digits;
  return '';
}

async function postJson(path, body) {
  const apiKey = clean(process.env.TERMII_API_KEY);
  const senderId = clean(process.env.TERMII_SENDER_ID);
  if (!apiKey || !senderId) {
    throw new AppError('Termii is not configured.', 'TERMII_NOT_CONFIGURED');
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
  let response;
  try {
    response = await fetch(`${baseUrl()}${path}`, {
      method: 'POST',
      cache: 'no-store',
      signal: controller.signal,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ api_key: apiKey, from: senderId, ...body })
    });
  } catch (error) {
    const aborted = error?.name === 'AbortError';
    console.error('[termii] network error', { aborted, message: error?.message });
    throw new AppError(
      aborted ? 'Termii request timed out.' : 'Could not reach Termii.',
      'TERMII_UNREACHABLE'
    );
  } finally {
    clearTimeout(timer);
  }

  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    const message = clean(data?.message || data?.error || 'Termii could not send the message.');
    console.error('[termii] request failed', { status: response.status, message });
    throw new AppError(message, 'TERMII_ERROR', { status: response.status });
  }
  return data;
}

export async function sendTermiiSms({ to, message }) {
  const phone = normalizePhoneNumber(to);
  if (!phone) throw new AppError('Owner notification number is invalid.', 'INVALID_NOTIFICATION_NUMBER');
  const text = clean(message);
  if (!text) throw new AppError('Notification message is empty.', 'INVALID_NOTIFICATION');

  return postJson('/api/sms/send', {
    to: phone,
    sms: text,
    type: 'plain',
    channel: clean(process.env.TERMII_SMS_CHANNEL || 'generic')
  });
}

export async function sendTermiiWhatsApp({ to, message }) {
  const phone = normalizePhoneNumber(to);
  if (!phone) throw new AppError('Owner notification number is invalid.', 'INVALID_NOTIFICATION_NUMBER');
  const text = clean(message);
  if (!text) throw new AppError('Notification message is empty.', 'INVALID_NOTIFICATION');

  // Termii WhatsApp API expects the message in `data.message` for the WhatsApp channel.
  // The device/inbox configuration is managed in Termii; sender ID is used as the `from` value.
  return postJson('/api/send/whatsapp', {
    to: phone,
    type: 'plain',
    channel: 'whatsapp',
    data: { message: text }
  });
}

export async function sendOwnerMessage({ to, message, channel = 'whatsapp' }) {
  if (channel === 'sms') return { channel: 'sms', result: await sendTermiiSms({ to, message }) };
  if (channel === 'whatsapp') return { channel: 'whatsapp', result: await sendTermiiWhatsApp({ to, message }) };
  throw new AppError('Unsupported notification channel.', 'INVALID_NOTIFICATION_CHANNEL');
}
