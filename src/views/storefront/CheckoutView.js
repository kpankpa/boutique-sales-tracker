'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { useStorefront } from './StorefrontProvider';
import { Field, Input } from '../components/ui';
import { formatDeliveryLabel } from '../format';
import { money, deliveryFeeOf, deliveryFeeLabel, deliveryIsQuote, deliveryNeedsAddress } from '../../viewmodels/storefront/cartMath';
import { trackShopEvent } from '../../viewmodels/storefront/analytics';
import { apiGet, apiPost } from '../../viewmodels/api';

const blankForm = {
  name: '',
  phone: '',
  email: '',
  delivery: '',
  address: '',
  note: ''
};

export default function CheckoutView() {
  const { catalog, cart, subtotal, refreshCatalog } = useStorefront();
  const [form, setForm] = useState(blankForm);
  const [attempted, setAttempted] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState('');
  const [revalidated, setRevalidated] = useState(false);
  const [acceptedTerms, setAcceptedTerms] = useState(false);
  const started = useRef(false);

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

  // Prices and stock in the bag are client-side, so check the live catalogue
  // once before sending shoppers to Paystack.
  useEffect(() => {
    let active = true;
    refreshCatalog().then((data) => {
      if (active) setRevalidated(Boolean(data));
    });
    return () => { active = false; };
  }, [refreshCatalog]);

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
    && revalidated
    && paymentsReady;

  const setField = (field, value) => setForm((current) => ({ ...current, [field]: value }));

  const pay = async () => {
    setAttempted(true);
    setSubmitError('');
    if (!valid) return;
    setSubmitting(true);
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
        customer: { name: form.name, phone: form.phone, email: form.email },
        deliveryOption: selectedDelivery.label,
        deliveryAddress: form.address,
        note: form.note,
        items: cart.map((item) => ({ sku: item.sku, qty: item.qty }))
      });
      if (!result?.authorizationUrl) {
        throw new Error('We could not start your payment. Please try again.');
      }
      window.location.assign(result.authorizationUrl);
    } catch (failure) {
      setSubmitError(failure.message || 'Payment could not be started. Please try again.');
      setSubmitting(false);
    }
  };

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
    <div className="shop-page shop-two-col">
      <section className="shop-panel">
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
                  <span className="shop-choice-dot" aria-hidden="true" />
                  <span>
                    {formatDeliveryLabel(option.label)}
                    <small className="shop-choice-fee">{deliveryFeeLabel(option)}</small>
                  </span>
                </label>
              ))}
            </div>
            {attempted && deliveryError && <small className="shop-field-error">{deliveryError}</small>}
            <p className="muted small" style={{ marginTop: 10 }}>
              For deliveries where the fee is not fixed, we will confirm the delivery cost with you after order confirmation before dispatch.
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
          <button type="button" className="btn btn-primary shop-pay-button" onClick={pay} disabled={submitting || !revalidated || !paymentsReady}>
            {submitting ? 'Opening secure checkout...' : `Pay ${money(total)} securely`}
          </button>
        </div>

        {!revalidated && (
          <div className="alert alert-error" role="status">
            Live prices and stock could not be checked. Reload this page before paying.
          </div>
        )}
        {revalidated && !paymentsReady && (
          <div className="alert alert-warn" role="status">
            Online payment is temporarily unavailable. Please contact us for help completing your order.
          </div>
        )}
        {submitError && <div className="alert alert-error" role="alert">{submitError}</div>}

        <p className="muted shop-pay-note">
          Pay by card, mobile money, or bank transfer. Your order is confirmed once payment succeeds.
          If your chosen size becomes unavailable before then, we will contact you to arrange a refund or suitable alternative.
        </p>
      </section>

      <aside className="shop-panel shop-summary">
        <h2>Order summary</h2>
        <div className="shop-preview-lines">
          {cart.map((item) => (
            <div className="shop-preview-row" key={item.key}>
              <span>
                <strong>{item.qty} x {item.name}</strong>
                <small>{item.size ? `${item.sizeLabel}: ${item.size}` : 'One size'} . {item.sku}</small>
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
            Delivery fee is not included in this payment. We will confirm the delivery fee with you after your order is confirmed.
          </p>
        )}
      </aside>
    </div>
  );
}
