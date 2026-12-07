import { AppError } from '../errors';

const RESEND_TIMEOUT_MS = Math.max(3000, Number(process.env.RESEND_TIMEOUT_MS) || 15000);

function clean(value) {
  return String(value ?? '').trim();
}

export function resendConfigured() {
  return Boolean(clean(process.env.RESEND_API_KEY));
}

export function ownerEmailConfigured() {
  return resendConfigured() && Boolean(clean(process.env.OWNER_NOTIFY_EMAIL));
}

function getConfig() {
  const apiKey = clean(process.env.RESEND_API_KEY);
  const from = clean(process.env.OWNER_NOTIFY_EMAIL_FROM) || 'Sneakwise <onboarding@resend.dev>';
  const to = clean(process.env.OWNER_NOTIFY_EMAIL);
  if (!apiKey) throw new AppError('Email notifications are not configured.', 'RESEND_NOT_CONFIGURED', 503);
  if (!to) throw new AppError('Owner notification email is not configured.', 'OWNER_EMAIL_NOT_CONFIGURED', 503);
  return { apiKey, from, to };
}

async function postJson(url, body, headers) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), RESEND_TIMEOUT_MS);
  try {
    const response = await fetch(url, {
      method: 'POST',
      headers,
      body: JSON.stringify(body),
      signal: controller.signal
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) {
      const message = data?.message || data?.error || `Resend request failed (${response.status}).`;
      throw new AppError(message, 'RESEND_ERROR', response.status >= 500 ? 502 : 400);
    }
    return data;
  } catch (error) {
    if (error instanceof AppError) throw error;
    if (error?.name === 'AbortError') {
      throw new AppError('Email notification timed out. Please try again.', 'RESEND_TIMEOUT', 504);
    }
    throw new AppError('Could not reach the email service. Check the connection and try again.', 'RESEND_NETWORK_ERROR', 502);
  } finally {
    clearTimeout(timer);
  }
}

export async function sendOwnerEmail({ subject, text }) {
  const config = getConfig();
  const data = await postJson(
    'https://api.resend.com/emails',
    {
      from: config.from,
      to: [config.to],
      subject: clean(subject).slice(0, 120) || 'Sneakwise notification',
      text: clean(text).slice(0, 5000)
    },
    {
      Authorization: `Bearer ${config.apiKey}`,
      'Content-Type': 'application/json'
    }
  );
  return { id: data?.id || null };
}
