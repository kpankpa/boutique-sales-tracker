'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { useStorefront } from './StorefrontProvider';
import { Field, Input } from '../components/ui';
import { formatDeliveryLabel } from '../format';
import { money, deliveryFeeOf, deliveryFeeLabel, deliveryIsQuote, deliveryNeedsAddress } from '../../viewmodels/storefront/cartMath';
import { trackShopEvent } from '../../viewmodels/storefront/analytics';
import { apiGet, apiPost } from '../../viewmodels/api';
import BrandLoader from '../components/BrandLoader';

const blankForm = {
  name: '',
  phone: '',
  email: '',
  delivery: '',
  address: '',
  note: ''
};

function createCheckoutAttemptKey() {
  if (window.crypto?.randomUUID) return window.crypto.randomUUID();
  const bytes = new Uint8Array(16);
  window.crypto.getRandomValues(bytes);
  return Array.from(bytes, (value) => value.toString(16).padStart(2, '0')).join('');
}

export default function CheckoutView() {
  const { catalog, cart, subtotal, refreshCatalog, storageReady } = useStorefront();
  const [form, setForm] = useState(blankForm);
  const [attempted, setAttempted] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState('');
  const [catalogCheckState, setCatalogCheckState] = useState('checking');
  const [acceptedTerms, setAcceptedTerms] = useState(false);
  const started = useRef(false);
  const paymentStarted = useRef(false);
  const submittingLock = useRef(false);
  const checkoutAttempt = useRef(null);

  const deliveryOptions = useMemo(
    () => (Array.isArray(catalog.deliveryOptions) ? catalog.deliveryOptions : []),
    [catalog.deliveryOptions]
  );

  useEffect(() => {
    setForm((current) => ({
      ...current,
      delivery: current.delivery || deliveryOptions[0]?.label || ''
    }));
  }, [deliveryOptions]);

  // Returning from hosted checkout can restore this page from the browser's
  // back-forward cache with its old submitting state. Unlock it on return.
  useEffect(() => {
    const handlePageShow = (event) => {
      if (!event.persisted || !paymentStarted.current) return;
      paymentStarted.current = false;
      submittingLock.current = false;
      setSubmitting(false);
      setSubmitError('Payment was not completed. Your bag is still here if you would like to try again.');
    };
    window.addEventListener('pageshow', handlePageShow);
    return () => window.removeEventListener('pageshow', handlePageShow);
  }, []);

  // Prices and stock in the bag are client-side, so check the live catalogue
  // once before sending shoppers to Paystack.
  useEffect(() => {
    if (!storageReady) return undefined;
    let active = true;
    refreshCatalog().then((data) => {
      if (active) setCatalogCheckState(data ? 'ready' : 'failed');
    });
    return () => { active = false; };
  }, [refreshCatalog, storageReady]);

  // Prefill from signed-in account, then fall back to saved local details.
  useEffect(() => {
    let active = true;
    (async () => {
      try {
        const res = await apiGet('/shop/account/me');
        const account = res?.account;
        if (active && account) {
          setForm((current) => ({
            ...current,
            name: current.name || account.name || '',
            phone: current.phone || account.phone || '',
            email: current.email || account.email || '',
            address: current.address || account.defaultAddress || ''
          }));
          return;
        }
      } catch {}
      try {
        const raw = localStorage.getItem('sneakwise_shop_profile');
        const saved = raw ? JSON.parse(raw) : null;
        if (active && saved && typeof saved === 'object') {
          setForm((current) => ({
            ...current,
            name: current.name || saved.name || '',
            phone: current.phone || saved.phone || '',
            email: current.email || saved.email || '',
            address: current.address || saved.address || ''
          }));
        }
      } catch {}
    })();
    return () => { active = false; };
  }, []);

  useEffect(() => {
    if (started.current || cart.length === 0) return;
    started.current = true;
    trackShopEvent('checkout_start', { meta: { lines: cart.length, value: subtotal } });
  }, [cart.length, subtotal]);

  const selectedDelivery = deliveryOptions.find((option) => option.label === form.delivery)
    || deliveryOptions[0]
    || null;
  const deliveryFee = deliveryFeeOf(selectedDelivery);
  const deliveryQuote = deliveryIsQuote(selectedDelivery);
  const total = Number((subtotal + deliveryFee).toFixed(2));
  const paymentsReady = Boolean(catalog.paymentsEnabled);
  const needsAddress = Boolean(selectedDelivery && deliveryNeedsAddress(selectedDelivery));

  const nameError = form.name.trim().length < 2 ? 'Enter your name.' : '';
  const phoneDigits = form.phone.replace(/\D/g, '');
  const phoneError = phoneDigits.length < 8 || phoneDigits.length > 15 ? 'Enter a valid phone number.' : '';
  const emailValid = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(form.email.trim());
  const emailError = emailValid ? '' : 'Enter a valid email for your receipt.';
  const deliveryError = selectedDelivery ? '' : 'Choose how you want to receive the order.';
  const addressError = needsAddress && form.address.trim().length < 8
    ? 'Enter the delivery address (house or office, street, area and city).'
    : '';
  const termsError = acceptedTerms ? '' : 'Please review and accept the terms before paying.';
  const valid = cart.length > 0
    && !nameError
    && !phoneError
    && !emailError
    && !deliveryError
    && !addressError
    && !termsError
    && catalogCheckState === 'ready'
    && paymentsReady;

  const setField = (field, value) => setForm((current) => ({ ...current, [field]: value }));

  const pay = async () => {
    if (submittingLock.current) return;
    setAttempted(true);
    setSubmitError('');
    if (!valid) return;
    const payload = {
      customer: { name: form.name, phone: form.phone, email: form.email },
      deliveryOption: selectedDelivery.label,
      deliveryAddress: form.address,
      note: form.note,
      items: cart.map((item) => ({ sku: item.sku, qty: item.qty }))
    };
    const fingerprint = JSON.stringify(payload);
    if (!checkoutAttempt.current || checkoutAttempt.current.fingerprint !== fingerprint) {
      checkoutAttempt.current = {
        fingerprint,
        key: createCheckoutAttemptKey()
      };
    }
    submittingLock.current = true;
    paymentStarted.current = true;
    setSubmitting(true);
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 25000);
    try {
      try {
        localStorage.setItem('sneakwise_shop_profile', JSON.stringify({
          name: form.name.trim(),
          phone: form.phone.trim(),
          email: form.email.trim(),
          address: form.address.trim()
        }));
      } catch {}
      const result = await apiPost('/shop/checkout', {
        ...payload,
        idempotencyKey: checkoutAttempt.current.key
      }, { signal: controller.signal });
      if (result?.completed && result.reference) {
        paymentStarted.current = false;
        submittingLock.current = false;
        window.location.assign(`/shop/order/${encodeURIComponent(result.reference)}`);
        return;
      }
      if (!result?.authorizationUrl) {
        throw new Error('We could not start your payment. Please try again.');
      }
      window.location.assign(result.authorizationUrl);
    } catch (failure) {
      paymentStarted.current = false;
      submittingLock.current = false;
      if (failure.code === 'CHECKOUT_RETRY' || failure.code === 'IDEMPOTENCY_CONFLICT' || failure.code === 'PAYMENT_START_FAILED') {
        checkoutAttempt.current = null;
      }
      setSubmitError(failure.name === 'AbortError'
        ? 'Checkout is taking longer than expected. Please try again.'
        : (failure.message || 'We could not start checkout. Please try again.'));
      setSubmitting(false);
    } finally {
      clearTimeout(timeout);
    }
  };

  if (!storageReady) return <BrandLoader label="Preparing checkout" />;

  if (cart.length === 0) {
    return (
      <section className="shop-panel shop-empty">
        <span className="shop-empty-icon" aria-hidden="true">🧾</span>
        <h1>Your bag is empty</h1>
        <p>Add a product to your bag before checking out.</p>
        <a className="btn btn-primary" href="/shop">Browse products</a>
      </section>
    );
  }

  return (
    <div className="shop-page shop-two-col shop-checkout-layout">
      <section className="shop-panel shop-checkout-form">
        <div className="shop-panel-head">
          <div>
            <span className="shop-eyebrow">Secure checkout</span>
            <h1>Checkout</h1>
          </div>
          <a href="/shop/cart">Edit bag</a>
        </div>

        <p className="muted small">
          Have an account? <a href="/shop/account">Sign in</a> to fill your details faster. Guest checkout is also available.
        </p>
        <div className="shop-form-grid">
          <Field label="Your name" required error={attempted ? nameError : ''}>
            <Input value={form.name} onChange={(event) => setField('name', event.target.value)} placeholder="e.g. Kwame Mensah" maxLength={80} required />
          </Field>
          <Field label="Phone number" required error={attempted ? phoneError : ''}>
            <Input type="tel" value={form.phone} onChange={(event) => setField('phone', event.target.value)} placeholder="024 123 4567" maxLength={30} required />
          </Field>
          <Field label="Email for your receipt" required error={attempted ? emailError : ''} hint="Your receipt will be sent to this email after payment.">
            <Input type="email" value={form.email} onChange={(event) => setField('email', event.target.value)} placeholder="you@example.com" maxLength={160} required />
          </Field>

          <fieldset className="shop-choice-group" aria-invalid={Boolean(attempted && deliveryError)}>
            <legend>Delivery</legend>
            <div className="shop-choice-grid">
              {deliveryOptions.map((option) => (
                <label
                  key={option.label}
                  className={`shop-choice${selectedDelivery?.label === option.label ? ' active' : ''}`}
                >
                  <input
                    type="radio"
                    name="delivery"
                    value={option.label}
                    checked={selectedDelivery?.label === option.label}
                    onChange={() => setField('delivery', option.label)}
                  />
                  <span>
                    {formatDeliveryLabel(option.label)}
                    <small className="shop-choice-fee">{deliveryFeeLabel(option)}</small>
                  </span>
                </label>
              ))}
            </div>
            {attempted && deliveryError && <small className="shop-field-error">{deliveryError}</small>}
            <p className="muted small" style={{ marginTop: 10 }}>
              The delivery fee is shown above when it is fixed. If it is not listed, we will tell you the cost before delivery.
            </p>
          </fieldset>

          <Field
            label={needsAddress ? 'Delivery address' : 'Address (optional for pickup)'}
            required={needsAddress}
            error={attempted ? addressError : ''}
            hint={needsAddress
              ? 'House or office, street, area and city. Add a landmark if it helps the rider.'
              : 'Pickup orders do not need an address.'}
          >
            <textarea
              className="input shop-textarea"
              value={form.address}
              onChange={(event) => setField('address', event.target.value)}
              placeholder="e.g. 12 Oxford Street, Osu, Accra. Blue gate beside the pharmacy"
              maxLength={240}
              rows={2}
              required={needsAddress}
            />
          </Field>

          <Field label="Anything else?" hint="Optional note for Sneakwise. Never enter card or MoMo PIN details here.">
            <textarea
              className="input shop-textarea"
              value={form.note}
              onChange={(event) => setField('note', event.target.value)}
              placeholder="Optional. Landmark, preferred delivery time, etc."
              maxLength={300}
              rows={3}
            />
          </Field>
        </div>

        <label className="shop-terms-check">
          <input
            type="checkbox"
            checked={acceptedTerms}
            onChange={(event) => setAcceptedTerms(event.target.checked)}
          />
          <span>
            I have read and agree to the <a href="/shop/terms" target="_blank" rel="noreferrer">Terms and Conditions</a>, including the delivery and refund policy.
          </span>
        </label>
        {attempted && termsError && <small className="shop-field-error">{termsError}</small>}

        <div className="shop-checkout-actions">
          <button type="button" className="btn btn-primary shop-pay-button" onClick={pay} disabled={submitting || catalogCheckState !== 'ready' || !paymentsReady}>
            {submitting ? 'Opening secure checkout...' : (!paymentsReady ? 'Checkout is getting ready' : `Pay ${money(total)} securely`)}
          </button>
        </div>

        {catalogCheckState === 'checking' && (
          <div className="alert alert-info" role="status" aria-live="polite">
            Checking the latest prices and stock…
          </div>
        )}
        {catalogCheckState === 'failed' && (
          <div className="alert alert-error" role="alert">
            Live prices and stock could not be checked. Reload this page before paying.
          </div>
        )}
        {catalogCheckState === 'ready' && !paymentsReady && (
          <div className="alert alert-warn" role="status">
            We are getting checkout ready. Your bag is saved; please try again shortly.
          </div>
        )}
        {submitError && <div className="alert alert-error" role="alert">{submitError}</div>}

        <p className="muted shop-pay-note">
          Pay by card or mobile money. Your order is confirmed once payment succeeds.
          If your chosen size becomes unavailable before then, we will contact you to arrange a refund or suitable alternative.
        </p>
      </section>

      <aside className="shop-panel shop-summary shop-checkout-summary">
        <h2>Order summary</h2>
        <div className="shop-preview-lines">
          {cart.map((item) => (
            <div className="shop-preview-row" key={item.key}>
              <span>
                <strong>{item.qty} x {item.name}</strong>
                    <small>{item.colorway ? `${item.colorway} · ` : ''}{item.size ? `${item.sizeLabel}: ${item.size}` : 'One size'}</small>
              </span>
              <strong>{money(item.price * item.qty)}</strong>
            </div>
          ))}
        </div>
        <div className="shop-summary-row">
          <span>Subtotal</span>
          <strong>{money(subtotal)}</strong>
        </div>
        <div className="shop-summary-row">
          <span>Delivery{selectedDelivery ? `: ${formatDeliveryLabel(selectedDelivery.label)}` : ''}</span>
          <strong>{deliveryFeeLabel(selectedDelivery)}</strong>
        </div>
        <div className="shop-summary-total">
          <span>Total due now</span>
          <strong>{money(total)}</strong>
        </div>
        {deliveryQuote && (
          <p className="muted small">
            The delivery fee is not included in today's payment. We will tell you the cost before delivery.
          </p>
        )}
      </aside>
    </div>
  );
}
