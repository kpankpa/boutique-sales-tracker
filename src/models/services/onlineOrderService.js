import crypto from 'node:crypto';
import { AppError } from '../errors';
import { database } from '../database';
import { getStockQty } from '../repositories/activity';
import { findProductBySku } from '../repositories/products';
import { findCustomerByEmail, findCustomerByPhone, insertCustomer } from '../repositories/customers';
import { findUserByUsername, insertUser } from '../repositories/users';
import { findSaleByReceipt } from '../repositories/sales';
import {
  findOnlineOrderByReference,
  findOnlineOrderByIdempotencyKey,
  findOnlineOrderWithLines,
  claimOnlineOrderFulfilment,
  releaseOnlineOrderFulfilment,
  insertOnlineOrder,
  insertOnlineOrderLines,
  listOnlineOrders,
  updateOnlineOrderUnlessPaid,
  updateOnlineOrder
} from '../repositories/onlineOrders';
import { recordPrepaidSale } from './saleService';
import { getShopSettings } from './storeService';
import {
  initializePaystackTransaction,
  isValidPaystackWebhookSignature,
  paystackConfigured,
  verifyPaystackTransaction
} from './paystackService';
import { hashPassword } from '../security';
import { addShopEvent } from '../repositories/shopEvents';
import { addOutboxEvent } from '../repositories/activity';
import { displayProductName } from '../productOptions';
import { notifyOwner } from './ownerNotificationService';
import { sendCustomerOrderReceiptEmail } from './resendService';

const ONLINE_STORE_USERNAME = 'online-store';
const MAX_LINES = 30;
const MAX_QTY_PER_LINE = 20;
const CURRENCY = 'GHS';

function cleanText(value, max) {
  return String(value ?? '').replace(/\s+/g, ' ').trim().slice(0, max);
}

function normalizeEmail(value) {
  const email = String(value ?? '').trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 160) {
    throw new AppError('Enter a valid email address for the payment receipt.', 'INVALID_CHECKOUT');
  }
  return email;
}

function normalizePhone(value) {
  const phone = String(value ?? '').replace(/[^\d+]/g, '');
  const digits = phone.replace(/\D/g, '');
  if (digits.length < 8 || digits.length > 15) {
    throw new AppError('Enter a valid phone number.', 'INVALID_CHECKOUT');
  }
  return phone;
}

// Pickup/collection choices do not need a street address; every other
// delivery choice does. Labels are owner-configurable, so match the common
// wording rather than a fixed list.
function deliveryNeedsAddress(label) {
  return !/pick\s*up|pickup|collect|in[- ]?store|boutique/i.test(String(label || ''));
}

function normalizeDeliveryAddress(value, deliveryLabel) {
  const address = cleanText(value, 240);
  if (deliveryNeedsAddress(deliveryLabel) && address.length < 8) {
    throw new AppError(
      'Enter the delivery address (house or office, street, area and city).',
      'INVALID_CHECKOUT'
    );
  }
  return address || null;
}

function makeOrderReference(now = new Date()) {
  const date = [
    String(now.getUTCFullYear()).slice(-2),
    String(now.getUTCMonth() + 1).padStart(2, '0'),
    String(now.getUTCDate()).padStart(2, '0')
  ].join('');
  const random = crypto.randomBytes(12).toString('hex').toUpperCase();
  return `SW-${date}-${random}`;
}

function checkoutFingerprint({ customerName, customerPhone, customerEmail, deliveryLabel, deliveryAddress, note, items }) {
  const canonical = {
    customerName,
    customerPhone,
    customerEmail,
    deliveryLabel: deliveryLabel.toLowerCase(),
    deliveryAddress,
    note,
    items: [...items].sort((left, right) => left.sku.localeCompare(right.sku))
  };
  return crypto.createHash('sha256').update(JSON.stringify(canonical)).digest('hex');
}

function resumeCheckoutAttempt(order, fingerprint) {
  if (order.checkout_fingerprint !== fingerprint) {
    throw new AppError('Your checkout details changed. Please try again.', 'IDEMPOTENCY_CONFLICT', 409);
  }
  if (order.sale_id || order.status === 'paid') {
    return {
      reference: order.reference,
      completed: true,
      subtotal: Number(order.subtotal) || 0,
      deliveryFee: Number(order.delivery_fee) || 0,
      total: Number(order.total) || 0,
      currency: order.currency || CURRENCY
    };
  }
  if (order.authorization_url && order.status === 'pending') {
    return {
      reference: order.reference,
      authorizationUrl: order.authorization_url,
      subtotal: Number(order.subtotal) || 0,
      deliveryFee: Number(order.delivery_fee) || 0,
      total: Number(order.total) || 0,
      currency: order.currency || CURRENCY
    };
  }
  const created = new Date(String(order.created_at || '').replace(' ', 'T') + 'Z').getTime();
  if (order.status === 'failed' || !Number.isFinite(created) || Date.now() - created > 60_000) {
    throw new AppError('This checkout attempt has ended. Please try again.', 'CHECKOUT_RETRY', 409);
  }
  throw new AppError('Your checkout is still being prepared. Please wait a moment and try again.', 'CHECKOUT_IN_PROGRESS', 409);
}

async function uniqueReference() {
  for (let attempt = 0; attempt < 6; attempt += 1) {
    const reference = makeOrderReference();
    if (!(await findOnlineOrderByReference(reference))) return reference;
  }
  throw new AppError('Could not create an order reference. Please try again.');
}

async function resolveFulfilmentBranch(settings) {
  if (!settings.fulfilmentBranchId) {
    throw new AppError(
      'Online order fulfilment is not set up. Add an active branch in Admin → Branches.',
      'NO_FULFILMENT_BRANCH'
    );
  }
  return { id: settings.fulfilmentBranchId, name: settings.fulfilmentBranchName };
}

function normalizeItems(input) {
  const rows = Array.isArray(input) ? input : [];
  if (!rows.length) throw new AppError('Add at least one item to the order.', 'INVALID_CHECKOUT');
  if (rows.length > MAX_LINES) throw new AppError('This order has too many lines.', 'INVALID_CHECKOUT');

  const merged = new Map();
  for (const row of rows) {
    const sku = String(row?.sku ?? '').trim().toUpperCase();
    const qty = Number(row?.qty);
    if (!sku) throw new AppError('An order item is missing its code.', 'INVALID_CHECKOUT');
    if (!Number.isFinite(qty) || qty <= 0) {
      throw new AppError('Every item needs a quantity of at least one.', 'INVALID_CHECKOUT');
    }
    const whole = Math.floor(qty);
    if (whole > MAX_QTY_PER_LINE) {
      throw new AppError(`You can order at most ${MAX_QTY_PER_LINE} of one item online.`, 'INVALID_CHECKOUT');
    }
    const existing = merged.get(sku);
    if (existing) {
      existing.qty = Math.min(MAX_QTY_PER_LINE, existing.qty + whole);
    } else {
      merged.set(sku, { sku, qty: whole });
    }
  }
  return [...merged.values()];
}

async function findOrCreateCustomer(order) {
  if (order.customer_id) return order.customer_id;
  let customer = await findCustomerByPhone(order.customer_phone);
  if (!customer) customer = await findCustomerByEmail(order.customer_email);
  if (customer) return customer.id;
  return insertCustomer({
    name: order.customer_name,
    phone: order.customer_phone,
    email: order.customer_email,
    consentAt: new Date().toISOString(),
    notes: 'Created from a paid online order.'
  });
}

async function ensureOnlineStoreUser() {
  const existing = await findUserByUsername(ONLINE_STORE_USERNAME);
  if (existing) return existing;

  try {
    await insertUser({
      name: 'Online store (Paystack)',
      username: ONLINE_STORE_USERNAME,
      passwordHash: hashPassword(crypto.randomBytes(24).toString('hex')),
      role: 'cashier',
      branchId: null
    });
  } catch (failure) {
    const raced = await findUserByUsername(ONLINE_STORE_USERNAME);
    if (!raced) throw failure;
    return raced;
  }

  const created = await findUserByUsername(ONLINE_STORE_USERNAME);
  if (!created) throw new AppError('Could not prepare the online order account.');
  // The account exists only to own online sales in the ledger; it must never
  // be able to sign in to the till.
  await database.execute({ sql: 'UPDATE users SET active = 0 WHERE id = ?', args: [created.id] });
  return { ...created, active: 0 };
}

async function fulfilPaidOrderRecord(order) {
  if (order.sale_id) return order;
  const toDatabaseTime = (date) => date.toISOString().slice(0, 19).replace('T', ' ');
  const lockedAt = toDatabaseTime(new Date());
  const staleBefore = toDatabaseTime(new Date(Date.now() - 2 * 60 * 1000));
  const claimed = await claimOnlineOrderFulfilment(order.reference, lockedAt, staleBefore);
  if (!claimed) return (await findOnlineOrderWithLines(order.reference)) || order;

  try {
    const current = await findOnlineOrderWithLines(order.reference);
    if (!current || current.sale_id || current.status !== 'paid') return current || order;

    const customerId = await findOrCreateCustomer(current);
    const systemUser = await ensureOnlineStoreUser();
    const result = await recordPrepaidSale({
      branchId: current.branch_id,
      userId: systemUser.id,
      customerId,
      paymentMethod: 'online',
      transactionRef: current.payment_reference || current.reference,
      clientRef: `online:${current.reference}`,
      lines: current.lines,
      discount: 0,
      deliveryFee: Number(current.delivery_fee) || 0,
      customerName: current.customer_name,
      deliveryOption: current.delivery_option,
      paymentReference: current.payment_reference || current.reference
    });

    await updateOnlineOrder(current.reference, {
      status: 'paid',
      customer_id: customerId,
      sale_id: result.saleId,
      receipt_no: result.receiptNo,
      fulfilment_error: null
    });

    return {
      ...current,
      status: 'paid',
      customer_id: customerId,
      sale_id: result.saleId,
      receipt_no: result.receiptNo,
      fulfilment_error: null,
      fulfilmentClaimed: true
    };
  } finally {
    await releaseOnlineOrderFulfilment(order.reference, lockedAt).catch(() => {});
  }
}

async function summarizeOrder(order) {
  let receipt = null;
  if (order.sale_id && order.receipt_no) {
    receipt = await findSaleByReceipt(order.receipt_no).catch(() => null);
  }
  return {
    reference: order.reference,
    status: order.status,
    paid: order.status === 'paid',
    needsAction: order.status === 'paid' && !order.sale_id,
    message: order.fulfilment_error || null,
    subtotal: Number(order.subtotal) || 0,
    deliveryFee: Number(order.delivery_fee) || 0,
    deliveryFeeStatus: order.delivery_fee_status || ((Number(order.delivery_fee) || 0) > 0 ? 'fixed' : 'fixed'),
    total: Number(order.total) || 0,
    currency: order.currency || CURRENCY,
    deliveryOption: order.delivery_option,
    deliveryAddress: order.delivery_address || null,
    customerName: order.customer_name,
    createdAt: order.created_at,
    paidAt: order.paid_at || null,
    receiptNo: order.receipt_no || null,
    paymentChannel: order.payment_channel || null,
    lines: (order.lines || []).map((line) => ({
      sku: line.sku,
      name: line.name,
      size: line.size,
      qty: line.qty,
      unitPrice: line.unitPrice,
      lineTotal: line.lineTotal
    })),
    receipt
  };
}

// Validates the basket against the live catalogue and stock, locks the prices
// into an online_orders record, then asks Paystack for a hosted checkout URL.
export async function startOnlineCheckout(input = {}, baseUrl) {
  const customer = input.customer || input;
  const customerName = cleanText(customer.name, 80);
  if (customerName.length < 2) {
    throw new AppError('Enter your name.', 'INVALID_CHECKOUT');
  }
  const customerPhone = normalizePhone(customer.phone);
  const customerEmail = normalizeEmail(customer.email);
  const note = cleanText(input.note, 300) || null;
  const deliveryLabel = cleanText(input.deliveryOption, 80);
  const deliveryAddressInput = cleanText(input.deliveryAddress, 240);
  const requested = normalizeItems(input.items);
  const suppliedIdempotencyKey = cleanText(input.idempotencyKey, 80);
  if (suppliedIdempotencyKey && !/^[a-z0-9_-]{20,80}$/i.test(suppliedIdempotencyKey)) {
    throw new AppError('Refresh checkout and try again.', 'INVALID_CHECKOUT', 400);
  }
  const idempotencyKey = suppliedIdempotencyKey || crypto.randomUUID();
  const fingerprint = checkoutFingerprint({
    customerName,
    customerPhone,
    customerEmail,
    deliveryLabel,
    deliveryAddress: deliveryAddressInput,
    note,
    items: requested
  });
  const existingAttempt = await findOnlineOrderByIdempotencyKey(idempotencyKey);
  if (existingAttempt) return resumeCheckoutAttempt(existingAttempt, fingerprint);

  if (!paystackConfigured()) {
    throw new AppError('We are getting checkout ready. Please try again shortly.', 'PAYMENTS_NOT_CONFIGURED');
  }
  const settings = await getShopSettings();
  if (!settings.onlinePaymentsEnabled) {
    throw new AppError('We are getting checkout ready. Please try again shortly.', 'PAYMENTS_DISABLED');
  }

  const delivery = settings.deliveryOptions.find(
    (option) => option.label.toLowerCase() === deliveryLabel.toLowerCase()
  );
  if (!delivery) {
    throw new AppError('Choose a delivery option.', 'INVALID_CHECKOUT');
  }
  const deliveryAddress = normalizeDeliveryAddress(deliveryAddressInput, delivery.label);
  const deliveryFeeQuoted = String(delivery.mode || '').toLowerCase() === 'quote';
  const deliveryFeeStatus = deliveryFeeQuoted ? 'quoted' : 'fixed';

  const branch = await resolveFulfilmentBranch(settings);

  const lines = [];
  for (const row of requested) {
    const product = await findProductBySku(row.sku);
    if (!product) {
      throw new AppError(`One of the items is no longer available (${row.sku}).`, 'ITEM_NOT_FOUND', {
        sku: row.sku
      });
    }
    const stock = await getStockQty(branch.id, product.id);
    const available = stock === null ? 0 : Number(stock);
    if (available < row.qty) {
      throw new AppError(
        `${displayProductName(product.name, product.size, product.colorway, product.brand)} only has ${Math.max(0, available)} left online.`,
        'INSUFFICIENT_STOCK',
        { sku: product.sku, name: product.name, requested: row.qty, available }
      );
    }
    const unitPrice = Number(product.price) || 0;
    lines.push({
      productId: Number(product.id),
      sku: product.sku,
      name: displayProductName(product.name, product.size, product.colorway, product.brand),
      size: product.size ?? null,
      qty: row.qty,
      unitPrice,
      lineTotal: Number((unitPrice * row.qty).toFixed(2))
    });
  }

  const subtotal = Number(lines.reduce((sum, line) => sum + line.lineTotal, 0).toFixed(2));
  const deliveryFee = deliveryFeeQuoted ? 0 : (Number(delivery.fee) || 0);
  const total = Number((subtotal + deliveryFee).toFixed(2));
  const amount = Math.round(total * 100);
  if (amount <= 0) {
    throw new AppError('This order total is not payable online.', 'INVALID_CHECKOUT');
  }

  const reference = await uniqueReference();
  // Link to existing POS customer when possible (keeps history unified).
  let orderId;
  try {
    orderId = await insertOnlineOrder({
      reference,
      branchId: branch.id,
      customerId: null,
      customerName,
      customerPhone,
      customerEmail,
      deliveryOption: delivery.label,
      deliveryAddress,
      deliveryFee,
      deliveryFeeStatus,
      idempotencyKey,
      checkoutFingerprint: fingerprint,
      note,
      subtotal,
      total,
      currency: CURRENCY
    });
  } catch (failure) {
    const racedAttempt = await findOnlineOrderByIdempotencyKey(idempotencyKey).catch(() => null);
    if (racedAttempt) return resumeCheckoutAttempt(racedAttempt, fingerprint);
    throw failure;
  }

  try {
    await insertOnlineOrderLines(orderId, lines);
    let customerId = null;
    try {
      let existingCustomer = await findCustomerByPhone(customerPhone);
      if (!existingCustomer) existingCustomer = await findCustomerByEmail(customerEmail);
      customerId = existingCustomer
        ? Number(existingCustomer.id)
        : await insertCustomer({
          name: customerName,
          phone: customerPhone,
          email: customerEmail,
          consentAt: new Date().toISOString(),
          notes: 'Created from online checkout.'
        });
    } catch {
      customerId = null; // do not block checkout on linking
    }
    await updateOnlineOrder(reference, { customer_id: customerId });
  } catch (failure) {
    await updateOnlineOrder(reference, {
      status: 'failed',
      fulfilment_error: 'Checkout could not be prepared.'
    }).catch(() => {});
    throw failure;
  }
  const order = await findOnlineOrderByReference(reference);

  const base = String(process.env.APP_URL || baseUrl || '').trim().replace(/\/+$/, '');
  const callbackUrl = `${base}/shop/order/${encodeURIComponent(reference)}`;

  // Best-effort owner alert: a customer is attempting an online purchase.
  await addOutboxEvent('online_checkout_started', order.id, {
    reference,
    total,
    customerName,
    deliveryOption: delivery.label,
    lines: lines.map((line) => ({ sku: line.sku, size: line.size, qty: line.qty, name: line.name }))
  }).catch(() => {});
  await notifyOwner('online_checkout_started', {
    reference,
    total,
    customerName,
    deliveryOption: delivery.label,
    lines
  }, { outboxEventType: 'online_checkout_started', outboxEntityId: order.id });

  try {
    const initialized = await initializePaystackTransaction({
      email: customerEmail,
      amount,
      currency: CURRENCY,
      reference,
      callbackUrl,
      metadata: {
        order_reference: reference,
        fulfilment_branch: branch.name,
        customer_name: customerName
      }
    });
    if (!initialized?.authorization_url) {
      throw new AppError('We could not open secure payment. Please try again.', 'PAYMENT_START_FAILED');
    }
    await updateOnlineOrder(reference, { authorization_url: initialized.authorization_url });
    return {
      reference,
      authorizationUrl: initialized.authorization_url,
      accessCode: initialized.access_code ?? null,
      subtotal,
      deliveryFee,
      total,
      currency: CURRENCY
    };
  } catch (failure) {
    await updateOnlineOrder(reference, {
      status: 'failed',
      fulfilment_error: failure.message || 'Payment could not be started.'
    }).catch(() => {});
    throw failure;
  }
}

// Verifies a payment with Paystack and fulfils it exactly once. Called by the
// return page and by the signed webhook, so either path can rescue the other.
export async function verifyAndFulfilOnlineOrder(reference) {
  const cleanReference = String(reference ?? '').trim();
  if (!cleanReference) throw new AppError('Provide an order reference.', 'INVALID_CHECKOUT');

  const order = await findOnlineOrderWithLines(cleanReference);
  if (!order) throw new AppError('Order not found.', 'ORDER_NOT_FOUND');

  if (order.sale_id) return summarizeOrder(order);
  if (order.status === 'cancelled') return summarizeOrder(order);

  const payment = await verifyPaystackTransaction(cleanReference);
  const verifiedReference = String(payment?.reference || '').trim();
  if (verifiedReference !== cleanReference) {
    await updateOnlineOrderUnlessPaid(cleanReference, {
      status: 'failed',
      fulfilment_error: 'Paystack returned a different transaction reference.'
    }).catch(() => {});
    throw new AppError('We could not verify this payment. Please contact Sneakwise with your order reference.', 'PAYMENT_MISMATCH');
  }
  const paid = String(payment?.status || '').toLowerCase() === 'success';

  if (!paid) {
    const paymentStatus = String(payment?.status || '').toLowerCase();
    const terminalFailure = ['failed', 'abandoned', 'reversed'].includes(paymentStatus);
    if (!terminalFailure) {
      await updateOnlineOrderUnlessPaid(cleanReference, {
        payment_reference: cleanReference,
        payment_channel: payment?.channel ?? null,
        fulfilment_error: null
      });
      const latest = await findOnlineOrderWithLines(cleanReference);
      return summarizeOrder(latest || { ...order, status: 'pending', payment_channel: payment?.channel ?? null, fulfilment_error: null });
    }
    await updateOnlineOrderUnlessPaid(cleanReference, {
      status: 'failed',
      payment_reference: cleanReference,
      payment_channel: payment?.channel ?? null,
      fulfilment_error: payment?.gateway_response || 'Payment was not completed.'
    });
    const latest = await findOnlineOrderWithLines(cleanReference);
    return summarizeOrder(latest || { ...order, status: 'failed', payment_channel: payment?.channel ?? null, fulfilment_error: payment?.gateway_response || 'Payment was not completed.' });
  }

  const expectedAmount = Math.round(Number(order.total) * 100);
  const paidAmount = Number(payment.amount);
  const paidCurrency = String(payment.currency || '').toUpperCase();
  if (paidAmount !== expectedAmount || paidCurrency !== String(order.currency || CURRENCY).toUpperCase()) {
    await updateOnlineOrderUnlessPaid(cleanReference, {
      status: 'failed',
      payment_reference: cleanReference,
      payment_channel: payment?.channel ?? null,
      fulfilment_error: 'The paid amount did not match the order total.'
    });
    throw new AppError('We could not verify this payment. Please contact Sneakwise with your order reference.', 'PAYMENT_MISMATCH');
  }

  const paidAt = payment.paid_at || new Date().toISOString();
  await updateOnlineOrder(cleanReference, {
    status: 'paid',
    payment_reference: cleanReference,
    payment_channel: payment?.channel ?? null,
    paid_at: paidAt
  });

  let updated = {
    ...order,
    status: 'paid',
    payment_reference: cleanReference,
    payment_channel: payment?.channel ?? null,
    paid_at: paidAt
  };

  try {
    updated = await fulfilPaidOrderRecord(updated);
    if (updated?.fulfilmentClaimed && updated.sale_id) {
      await addShopEvent({
        eventName: 'payment_succeeded',
        meta: {
          value: Number(order.total) || 0,
          lines: order.lines.length,
          channel: payment?.channel || 'paystack'
        }
      }).catch(() => {});

      // Best-effort customer receipt email (Resend). Never fail a paid/fulfilled order.
      await sendCustomerOrderReceiptEmail({
        to: order.customer_email,
        customerName: order.customer_name,
        reference: order.reference,
        receiptNo: updated.receipt_no || order.receipt_no,
        lines: order.lines,
        subtotal: order.subtotal,
        deliveryFee: order.delivery_fee,
        total: order.total,
        currency: order.currency || CURRENCY,
        deliveryOption: order.delivery_option,
        deliveryAddress: order.delivery_address,
        paymentReference: cleanReference,
        appUrl: process.env.APP_URL
      }).then((result) => {
        if (result?.skipped) console.info('[receipt-email] skipped', { reference: order.reference, reason: result.reason });
        else console.info('[receipt-email] sent', { reference: order.reference, id: result.id || null });
      }).catch((error) => {
        console.error('[receipt-email] failed', { reference: order.reference, message: error?.message });
      });
    }
  } catch (failure) {
    if (!(failure instanceof AppError)) throw failure;
    await updateOnlineOrder(cleanReference, { fulfilment_error: failure.message }).catch(() => {});
    updated = { ...updated, fulfilment_error: failure.message };
    await addOutboxEvent('online_order_paid_action_required', order.id, {
      reference: cleanReference,
      total: order.total,
      reason: failure.message
    }).catch(() => {});
    await notifyOwner('online_order_paid_action_required', {
      reference: cleanReference,
      total: order.total,
      paymentReference: cleanReference,
      customerName: order.customer_name,
      reason: failure.message
    }, { outboxEventType: 'online_order_paid_action_required', outboxEntityId: order.id });
  }

  return summarizeOrder(updated);
}

// Admin retry for a paid order whose stock check failed. Never charges again.
export async function fulfilPaidOrder(reference) {
  const cleanReference = String(reference ?? '').trim();
  const order = await findOnlineOrderWithLines(cleanReference);
  if (!order) throw new AppError('Order not found.', 'ORDER_NOT_FOUND');
  if (order.sale_id) return summarizeOrder(order);
  if (order.status !== 'paid') {
    throw new AppError('Only a paid order can be fulfilled.', 'ORDER_NOT_PAID');
  }
  try {
    const updated = await fulfilPaidOrderRecord(order);
    if (updated?.fulfilmentClaimed && updated.sale_id) {
      await sendCustomerOrderReceiptEmail({
        to: order.customer_email,
        customerName: order.customer_name,
        reference: order.reference,
        receiptNo: updated.receipt_no || order.receipt_no,
        lines: order.lines,
        subtotal: order.subtotal,
        deliveryFee: order.delivery_fee,
        total: order.total,
        currency: order.currency || CURRENCY,
        deliveryOption: order.delivery_option,
        deliveryAddress: order.delivery_address,
        paymentReference: order.payment_reference || order.reference,
        appUrl: process.env.APP_URL
      }).catch((error) => {
        console.error('[receipt-email] failed', { reference: order.reference, message: error?.message });
      });
    }
    return summarizeOrder(updated);
  } catch (failure) {
    if (failure instanceof AppError) {
      await updateOnlineOrder(cleanReference, { fulfilment_error: failure.message }).catch(() => {});
    }
    throw failure;
  }
}

export async function listAdminOnlineOrders() {
  return listOnlineOrders({ limit: 200 });
}

// Full record for the Admin → Online orders detail panel. Customer contact
// details and the delivery address stay inside the authenticated admin area.
export async function getAdminOnlineOrderDetail(reference) {
  const cleanReference = String(reference ?? '').trim();
  if (!cleanReference) throw new AppError('Provide an order reference.', 'INVALID_CHECKOUT');
  const order = await findOnlineOrderWithLines(cleanReference);
  if (!order) throw new AppError('Order not found.', 'ORDER_NOT_FOUND');
  return {
    ...(await summarizeOrder(order)),
    customerEmail: order.customer_email,
    customerPhone: order.customer_phone,
    note: order.note || null,
    paymentReference: order.payment_reference || null,
    branchName: order.branch_name || null,
    updatedAt: order.updated_at || null
  };
}

// Customer-facing tracking. The random order reference is matched with the
// email used at checkout so an order cannot be read from a guessed reference.
export async function lookupOnlineOrder(reference, email) {
  const cleanReference = String(reference ?? '').trim();
  if (!cleanReference) throw new AppError('Enter the order reference.', 'INVALID_CHECKOUT');
  let cleanEmail;
  try {
    cleanEmail = normalizeEmail(email);
  } catch {
    throw new AppError('Enter the email used at checkout.', 'INVALID_CHECKOUT');
  }

  const order = await findOnlineOrderWithLines(cleanReference);
  const owner = String(order?.customer_email || '').trim().toLowerCase();
  if (!order || owner !== cleanEmail) {
    throw new AppError('No order matches that reference and email.', 'ORDER_NOT_FOUND');
  }

  const { receipt, ...safe } = await summarizeOrder(order);
  return safe;
}

export async function handlePaystackWebhook(rawBody, signatures) {
  if (!isValidPaystackWebhookSignature(rawBody, signatures)) {
    throw new AppError('Invalid Paystack signature.', 'INVALID_SIGNATURE');
  }
  let event;
  try {
    event = JSON.parse(rawBody);
  } catch {
    throw new AppError('Invalid webhook payload.', 'INVALID_PAYLOAD');
  }

  const eventName = String(event?.event || '').trim().toLowerCase();
  if (eventName !== 'charge.success') return { ok: true, ignored: true };

  const reference = String(event?.data?.reference || '').trim();
  if (!reference) return { ok: true, ignored: true };

  const order = await findOnlineOrderByReference(reference);
  if (!order) {
    // Unknown reference: acknowledge to prevent endless retries.
    console.warn('[paystack-webhook] unknown order reference', { reference });
    return { ok: true, ignored: true };
  }

  try {
    await verifyAndFulfilOnlineOrder(reference);
  } catch (error) {
    // Payment mismatch / invalid state should be visible in logs but not crash the process.
    console.error('[paystack-webhook] fulfilment failed', {
      reference,
      code: error?.code,
      message: error?.message
    });
    if (error instanceof AppError && ['ORDER_NOT_FOUND', 'INVALID_SIGNATURE', 'INVALID_PAYLOAD'].includes(error.code)) {
      throw error;
    }
    // Acknowledge so Paystack does not hammer a known bad-order case; admin can retry fulfilment.
    return { ok: true, handled: false, error: error?.code || 'FULFILMENT_FAILED' };
  }

  return { ok: true, handled: true };
}
