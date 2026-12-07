import {
  ownerNotificationConfig,
  normalizePhoneNumber,
  sendOwnerMessage,
  termiiConfigured
} from './termiiService';
import { markLatestOutboxEvent } from '../repositories/activity';
import { ownerEmailConfigured, sendOwnerEmail } from './resendService';

function clean(value) {
  return String(value ?? '').trim();
}

function money(amount) {
  const value = Number(amount) || 0;
  return `GHS ${value.toFixed(2)}`;
}

function lineSummary(lines = [], max = 4) {
  const items = (Array.isArray(lines) ? lines : []).slice(0, max).map((line) => {
    const qty = Number(line.qty) || 0;
    const name = clean(line.name || line.sku || 'Item');
    return `${qty}x ${name}`;
  });
  const remaining = Math.max(0, (Array.isArray(lines) ? lines.length : 0) - max);
  if (remaining > 0) items.push(`+${remaining} more`);
  return items.join(', ');
}

function buildMessage(eventType, payload = {}) {
  const company = clean(payload.companyName || 'Sneakwise');

  if (eventType === 'sale_created') {
    return [
      `${company}: New POS sale recorded.`,
      `Receipt: ${clean(payload.receiptNo) || 'N/A'}`,
      `Total: ${money(payload.total)}`,
      `Payment: ${clean(payload.paymentMethod || 'unknown').toUpperCase()}`,
      payload.transactionRef ? `Ref: ${clean(payload.transactionRef)}` : null,
      payload.cashier ? `Cashier: ${clean(payload.cashier)}` : null,
      payload.lines?.length ? `Items: ${lineSummary(payload.lines)}` : null
    ].filter(Boolean).join('\n');
  }

  if (eventType === 'online_order_paid') {
    return [
      `${company}: Online order paid.`,
      `Receipt: ${clean(payload.receiptNo) || 'N/A'}`,
      `Total: ${money(payload.total)}`,
      payload.paymentReference ? `Paystack ref: ${clean(payload.paymentReference)}` : null,
      payload.customerName ? `Customer: ${clean(payload.customerName)}` : null,
      payload.deliveryOption ? `Delivery: ${clean(payload.deliveryOption)}` : null,
      payload.lines?.length ? `Items: ${lineSummary(payload.lines)}` : null
    ].filter(Boolean).join('\n');
  }

  if (eventType === 'online_checkout_started') {
    return [
      `${company}: New online checkout started.`,
      `Order ref: ${clean(payload.reference) || 'N/A'}`,
      `Total: ${money(payload.total)}`,
      payload.customerName ? `Customer: ${clean(payload.customerName)}` : null,
      payload.deliveryOption ? `Delivery: ${clean(payload.deliveryOption)}` : null,
      payload.lines?.length ? `Items: ${lineSummary(payload.lines)}` : null
    ].filter(Boolean).join('\n');
  }

  if (eventType === 'online_order_paid_action_required') {
    return [
      `${company}: Online order paid but needs action.`,
      `Order ref: ${clean(payload.reference) || 'N/A'}`,
      `Total: ${money(payload.total)}`,
      payload.paymentReference ? `Paystack ref: ${clean(payload.paymentReference)}` : null,
      payload.customerName ? `Customer: ${clean(payload.customerName)}` : null,
      payload.reason ? `Issue: ${clean(payload.reason)}` : null
    ].filter(Boolean).join('\n');
  }

  return `${company}: ${clean(eventType)} event received.`;
}

export function getOwnerNotificationStatus() {
  const config = ownerNotificationConfig();
  return {
    configured: termiiConfigured() || ownerEmailConfigured(),
    termiiConfigured: termiiConfigured(),
    emailConfigured: ownerEmailConfigured(),
    channel: config.channel,
    destination: config.number || config.destination || '',
    sender: config.sender || '',
    enabled: config.enabled
  };
}

async function sendToConfiguredChannels(message, eventType) {
  const config = ownerNotificationConfig();
  const number = normalizePhoneNumber(config.number);
  const channels = config.channel === 'both' ? ['whatsapp', 'sms'] : [config.channel];
  const wantsEmail = ownerEmailConfigured() && (String(process.env.OWNER_NOTIFY_CHANNEL || '').toLowerCase().includes('email') || !termiiConfigured());

  if (!config.enabled) {
    return { ok: false, skipped: true, reason: 'Owner notifications are disabled.', channels, number };
  }
  if (!number && !wantsEmail) {
    return { ok: false, skipped: true, reason: 'OWNER_NOTIFY_NUMBER is not configured.', channels, number };
  }
  if (!termiiConfigured() && !wantsEmail) {
    return { ok: false, skipped: true, reason: 'Termii is not configured.', channels, number };
  }

  const results = [];
  if (termiiConfigured() && number) {
    for (const channel of channels) {
      try {
        const response = await sendOwnerMessage({ to: number, message, channel });
        results.push({ channel, ok: true, response: response.result });
      } catch (error) {
        results.push({ channel, ok: false, error: error?.message || 'Failed to send notification.' });
      }
    }
  }

  if (wantsEmail) {
    try {
      await sendOwnerEmail({ subject: `Sneakwise: ${String(eventType || 'notification').replace(/_/g, ' ')}`, text: message });
      results.push({ channel: 'email', ok: true });
    } catch (error) {
      results.push({ channel: 'email', ok: false, error: error?.message || 'Failed to send email notification.' });
    }
  }

  const ok = results.some((entry) => entry.ok);
  return {
    ok,
    skipped: results.length === 0,
    channels: results.map((r) => r.channel),
    number,
    results,
    error: ok ? null : results.map((entry) => `${entry.channel}: ${entry.error}`).join(' | ')
  };
}

// Sends an owner notification. Never throws: callers should not fail sales/payments because of messaging.
export async function notifyOwner(eventType, payload = {}, options = {}) {
  try {
    const message = buildMessage(eventType, payload);
    const result = await sendToConfiguredChannels(message, eventType);
    if (options.outboxEventType && options.outboxEntityId) {
      const channel = result.channels?.join(',') || null;
      const recipient = result.number || process.env.OWNER_NOTIFY_EMAIL || null;
      if (result.skipped) {
        await markLatestOutboxEvent(options.outboxEventType, options.outboxEntityId, {
          status: 'skipped', error: result.reason, channel, recipient
        }).catch(() => {});
      } else if (result.ok) {
        await markLatestOutboxEvent(options.outboxEventType, options.outboxEntityId, {
          status: 'sent', channel, recipient
        }).catch(() => {});
      } else {
        await markLatestOutboxEvent(options.outboxEventType, options.outboxEntityId, {
          status: 'failed', error: result.error, channel, recipient
        }).catch(() => {});
      }
    }

    if (result.skipped) {
      console.info('[notify-owner] skipped', { eventType, reason: result.reason });
    } else if (!result.ok) {
      console.error('[notify-owner] failed', { eventType, error: result.error });
    } else {
      console.info('[notify-owner] sent', { eventType, channels: result.channels });
    }
    return { ...result, eventType, message };
  } catch (error) {
    console.error('[notify-owner] unexpected failure', { eventType, message: error?.message });
    return { ok: false, skipped: false, eventType, error: error?.message || 'Unexpected notification failure.' };
  }
}
