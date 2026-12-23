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

export function customerEmailConfigured() {
  return resendConfigured();
}

function getBaseConfig() {
  const apiKey = clean(process.env.RESEND_API_KEY);
  const from = clean(process.env.RESEND_FROM_EMAIL) || clean(process.env.OWNER_NOTIFY_EMAIL_FROM) || 'Sneakwise <onboarding@resend.dev>';
  const replyTo = clean(process.env.RESEND_REPLY_TO) || clean(process.env.OWNER_NOTIFY_EMAIL) || undefined;
  if (!apiKey) throw new AppError('Email notifications are not configured.', 'RESEND_NOT_CONFIGURED', 503);
  return { apiKey, from, replyTo };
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
      const message = data?.message || data?.error?.message || data?.name || `Resend request failed (${response.status}).`;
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

export async function sendEmail({ to, subject, text, html, replyTo }) {
  const config = getBaseConfig();
  const recipient = clean(to);
  if (!recipient) throw new AppError('Recipient email is required.', 'EMAIL_RECIPIENT_REQUIRED', 400);
  const payload = {
    from: config.from,
    to: [recipient],
    subject: clean(subject).slice(0, 120) || 'Sneakwise notification',
    ...(text ? { text: clean(text).slice(0, 10000) } : {}),
    ...(html ? { html: String(html).slice(0, 20000) } : {}),
    ...(replyTo || config.replyTo ? { reply_to: clean(replyTo || config.replyTo) } : {})
  };
  if (!payload.text && !payload.html) payload.text = 'Sneakwise notification.';
  const data = await postJson(
    'https://api.resend.com/emails',
    payload,
    {
      Authorization: `Bearer ${config.apiKey}`,
      'Content-Type': 'application/json'
    }
  );
  return { id: data?.id || null };
}

export async function sendOwnerEmail({ subject, text }) {
  const to = clean(process.env.OWNER_NOTIFY_EMAIL);
  if (!to) throw new AppError('Owner notification email is not configured.', 'OWNER_EMAIL_NOT_CONFIGURED', 503);
  return sendEmail({ to, subject, text });
}

export async function sendTestEmail(input = {}) {
  const to = clean(input.to || process.env.OWNER_NOTIFY_EMAIL);
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(to) || to.length > 160) {
    throw new AppError('Enter a valid test email address.', 'INVALID_EMAIL', 400);
  }
  return sendEmail({
    to,
    subject: 'Sneakwise email test',
    text: 'This is a test message from Sneakwise. Resend is configured and delivering email correctly.'
  });
}

function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function money(amount, currency = 'GHS') {
  const value = Number(amount) || 0;
  return `${currency} ${value.toFixed(2)}`;
}

export async function sendCustomerOrderReceiptEmail({
  to,
  customerName,
  reference,
  receiptNo,
  lines = [],
  subtotal,
  deliveryFee,
  total,
  currency = 'GHS',
  deliveryOption,
  deliveryAddress,
  paymentReference,
  appUrl
}) {
  if (!customerEmailConfigured()) {
    return { ok: false, skipped: true, reason: 'RESEND_NOT_CONFIGURED' };
  }
  const safeName = clean(customerName) || 'there';
  const orderRef = clean(reference);
  const receipt = clean(receiptNo);
  const base = clean(appUrl || process.env.APP_URL).replace(/\/+$/, '');
  const trackUrl = base ? `${base}/shop/track?reference=${encodeURIComponent(orderRef)}&email=${encodeURIComponent(clean(to))}` : '';
  const rows = (Array.isArray(lines) ? lines : []).map((line) => {
    const name = escapeHtml(line.name || line.sku || 'Item');
    const qty = Number(line.qty) || 0;
    const lineTotal = money(line.lineTotal ?? (Number(line.unitPrice) || 0) * qty, currency);
    return `<tr><td style="padding:6px 8px;border-bottom:1px solid #eee;">${name}</td><td style="padding:6px 8px;border-bottom:1px solid #eee;text-align:center;">${qty}</td><td style="padding:6px 8px;border-bottom:1px solid #eee;text-align:right;">${lineTotal}</td></tr>`;
  }).join('');

  const subject = `Your Sneakwise receipt${receipt ? ` (${receipt})` : ''}`;
  const text = [
    `Hi ${safeName},`,
    '',
    'Your payment was received and your Sneakwise order is confirmed.',
    receipt ? `Receipt: ${receipt}` : null,
    orderRef ? `Order reference: ${orderRef}` : null,
    paymentReference ? `Payment reference: ${paymentReference}` : null,
    '',
    'Items:',
    ...(Array.isArray(lines) ? lines : []).map((line) => `- ${Number(line.qty) || 0} x ${line.name || line.sku || 'Item'} (${money(line.lineTotal ?? (Number(line.unitPrice) || 0) * (Number(line.qty) || 0), currency)})`),
    '',
    `Subtotal: ${money(subtotal, currency)}`,
    `Delivery: ${money(deliveryFee, currency)}${deliveryOption ? ` (${deliveryOption})` : ''}`,
    `Total: ${money(total, currency)}`,
    deliveryAddress ? `Delivery address: ${deliveryAddress}` : null,
    trackUrl ? `Track your order: ${trackUrl}` : null,
    '',
    'Thank you for shopping with Sneakwise.'
  ].filter(Boolean).join('\n');

  const html = `
    <div style="font-family:Arial,sans-serif;max-width:640px;margin:0 auto;color:#111;">
      <h2 style="margin-bottom:8px;">Payment received</h2>
      <p>Hi ${escapeHtml(safeName)}, your Sneakwise order is confirmed.</p>
      <p style="margin:0 0 12px 0;">
        ${receipt ? `<strong>Receipt:</strong> ${escapeHtml(receipt)}<br/>` : ''}
        ${orderRef ? `<strong>Order reference:</strong> ${escapeHtml(orderRef)}<br/>` : ''}
        ${paymentReference ? `<strong>Payment reference:</strong> ${escapeHtml(paymentReference)}` : ''}
      </p>
      <table style="width:100%;border-collapse:collapse;margin:12px 0;">
        <thead><tr><th align="left" style="padding:6px 8px;border-bottom:2px solid #111;">Item</th><th style="padding:6px 8px;border-bottom:2px solid #111;">Qty</th><th align="right" style="padding:6px 8px;border-bottom:2px solid #111;">Amount</th></tr></thead>
        <tbody>${rows || '<tr><td colspan="3" style="padding:8px;">Items</td></tr>'}</tbody>
      </table>
      <p style="margin:0;">
        <strong>Subtotal:</strong> ${escapeHtml(money(subtotal, currency))}<br/>
        <strong>Delivery:</strong> ${escapeHtml(money(deliveryFee, currency))}${deliveryOption ? ` (${escapeHtml(deliveryOption)})` : ''}<br/>
        <strong>Total:</strong> ${escapeHtml(money(total, currency))}
      </p>
      ${deliveryAddress ? `<p><strong>Delivery address:</strong> ${escapeHtml(deliveryAddress)}</p>` : ''}
      ${trackUrl ? `<p><a href="${escapeHtml(trackUrl)}">Track your order</a></p>` : ''}
      <p style="color:#555;">Thank you for shopping with Sneakwise.</p>
    </div>`;

  const result = await sendEmail({ to: clean(to), subject, text, html });
  return { ok: true, ...result };
}
