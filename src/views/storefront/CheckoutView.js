'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { useStorefront } from './StorefrontProvider';
import { Field, Input } from '../components/ui';
import { money, deliveryFeeOf, deliveryNeedsAddress } from '../../viewmodels/storefront/cartMath';
import { buildWhatsappUrl, generalSupportMessage } from '../../viewmodels/storefront/support';
import { trackShopEvent } from '../../viewmodels/storefront/analytics';
import { apiPost } from '../../viewmodels/api';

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

  useEffect(() => {
    if (started.current || cart.length === 0) return;
    started.current = true;
    trackShopEvent('checkout_start', { meta: { lines: cart.length, value: subtotal } });
  }, [cart.length, subtotal]);

  const selectedDelivery = deliveryOptions.find((option) => option.label === form.delivery)
    || deliveryOptions[0]
    || null;
  const deliveryFee = deliveryFeeOf(selectedDelivery);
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
  const valid = cart.length > 0
    && !nameError
    && !phoneError
    && !emailError
    && !deliveryError
    && !addressError
    && revalidated
    && paymentsReady;

  const setField = (field, value) => setForm((current) => ({ ...current, [field]: value }));

  const pay = async () => {
    setAttempted(true);
    setSubmitError('');
    if (!valid) return;
    setSubmitting(true);
    try {
      const result = await apiPost('/shop/checkout', {
        customer: { name: form.name, phone: form.phone, email: form.email },
        deliveryOption: selectedDelivery.label,
        deliveryAddress: form.address,
        note: form.note,
        items: cart.map((item) => ({ sku: item.sku, qty: item.qty }))
      });
      if (!result?.authorizationUrl) {
        throw new Error('Paystack did not return a payment link. Please try again.');
      }
      window.location.assign(result.authorizationUrl);
    } catch (failure) {
      setSubmitError(failure.message || 'Payment could not be started. Please try again.');
      setSubmitting(false);
    }
  };

  const supportUrl = buildWhatsappUrl(catalog.whatsappNumber, generalSupportMessage(catalog.companyName));

  if (cart.length === 0) {
    return (
      <section className="shop-panel shop-empty">
        <span className="shop-empty-icon" aria-hidden="true">🧾</span>
        <h1>Nothing to check out</h1>
        <p>Add a pair to your bag first.</p>
        <a className="btn btn-primary" href="/shop">Browse sneakers</a>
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

        <div className="shop-form-grid">
          <Field label="Your name" required error={attempted ? nameError : ''}>
            <Input value={form.name} onChange={(event) => setField('name', event.target.value)} placeholder="e.g. Kwame Mensah" maxLength={80} required />
          </Field>
          <Field label="Phone number" required error={attempted ? phoneError : ''}>
            <Input type="tel" value={form.phone} onChange={(event) => setField('phone', event.target.value)} placeholder="024 123 4567" maxLength={30} required />
          </Field>
          <Field label="Email for your receipt" required error={attempted ? emailError : ''} hint="Paystack sends the payment receipt here.">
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
                    {option.label}
                    <small className="shop-choice-fee">{deliveryFeeOf(option) > 0 ? money(deliveryFeeOf(option)) : 'No fee'}</small>
                  </span>
                </label>
              ))}
            </div>
            {attempted && deliveryError && <small className="shop-field-error">{deliveryError}</small>}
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
              placeholder="e.g. 12 Oxford Street, Osu, Accra — blue gate beside the pharmacy"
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
              placeholder="Optional — landmark, preferred delivery time, etc."
              maxLength={300}
              rows={3}
            />
          </Field>
        </div>

        <div className="shop-checkout-actions">
          <button type="button" className="btn btn-primary shop-whatsapp" onClick={pay} disabled={submitting || !revalidated || !paymentsReady}>
            {submitting ? 'Opening Paystack…' : `Pay ${money(total)} with Paystack`}
          </button>
          {supportUrl && (
            <a className="btn btn-secondary" href={supportUrl} target="_blank" rel="noopener noreferrer">
              Chat with us
            </a>
          )}
        </div>

        {!revalidated && (
          <div className="alert alert-error" role="status">
            Live prices and stock could not be checked. Reload this page before paying.
          </div>
        )}
        {revalidated && !paymentsReady && (
          <div className="alert alert-warn" role="status">
            Online payment is not available right now. Please contact Sneakwise to complete your order.
          </div>
        )}
        {submitError && <div className="alert alert-error" role="alert">{submitError}</div>}

        <p className="muted shop-pay-note">
          You will be redirected to Paystack to pay securely by card, mobile money or bank.
          Sneakwise only records the sale after Paystack confirms the payment.
          By paying you agree to the delivery choice and fee shown above. If a pair sells out
          before your payment settles, we will contact you to swap or refund it.
        </p>
      </section>

      <aside className="shop-panel shop-summary">
        <h2>Order summary</h2>
        <div className="shop-preview-lines">
          {cart.map((item) => (
            <div className="shop-preview-row" key={item.key}>
              <span>
                <strong>{item.qty} × {item.name}</strong>
                <small>{item.size ? `${item.sizeLabel}: ${item.size}` : 'One size'} · {item.sku}</small>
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
          <span>Delivery{selectedDelivery ? ` · ${selectedDelivery.label}` : ''}</span>
          <strong>{deliveryFee > 0 ? money(deliveryFee) : 'Free'}</strong>
        </div>
        <div className="shop-summary-total">
          <span>Total</span>
          <strong>{money(total)}</strong>
        </div>
        <p className="muted">
          Stock is checked again when you pay. If a pair sells out in the meantime,
          we will contact you and refund or swap it.
        </p>
      </aside>
    </div>
  );
}
