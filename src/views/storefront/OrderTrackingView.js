'use client';

import { useEffect, useState } from 'react';
import { apiPost } from '../../viewmodels/api';
import { useStorefront } from './StorefrontProvider';
import { money } from '../../viewmodels/storefront/cartMath';
import { dateTime, formatDeliveryLabel } from '../format';
import { buildWhatsappUrl, generalSupportMessage } from '../../viewmodels/storefront/support';

function statusInfo(order) {
  if (order.status === 'paid' && !order.needsAction) {
    return { tone: 'success', label: order.receiptNo ? 'Paid and fulfilled' : 'Paid' };
  }
  if (order.status === 'paid') return { tone: 'warning', label: 'Paid, being prepared' };
  if (order.status === 'failed') return { tone: 'danger', label: 'Payment not completed' };
  if (order.status === 'cancelled') return { tone: 'neutral', label: 'Cancelled' };
  return { tone: 'neutral', label: 'Awaiting payment' };
}

export default function OrderTrackingView() {
  const { catalog } = useStorefront();
  const [reference, setReference] = useState('');
  const [email, setEmail] = useState('');
  const [attempted, setAttempted] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [order, setOrder] = useState(null);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const requested = new URLSearchParams(window.location.search).get('reference');
    if (requested) setReference(requested);
  }, []);

  const referenceError = reference.trim().length < 4 ? 'Enter the order reference from your receipt.' : '';
  const emailValid = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim());
  const emailError = emailValid ? '' : 'Enter the email you used at checkout.';

  const submit = async (event) => {
    event.preventDefault();
    setAttempted(true);
    setError('');
    if (referenceError || emailError) return;
    setLoading(true);
    setOrder(null);
    try {
      const result = await apiPost('/shop/order/lookup', {
        reference: reference.trim(),
        email: email.trim()
      });
      setOrder(result);
    } catch (failure) {
      setError(failure.message || 'That order could not be found.');
    } finally {
      setLoading(false);
    }
  };

  const supportUrl = buildWhatsappUrl(
    catalog.whatsappNumber,
    `${generalSupportMessage(catalog.companyName)} Reference: ${reference.trim() || 'n/a'}.`
  );

  const status = order ? statusInfo(order) : null;
  const deliveryFeeText = order?.deliveryFeeStatus === 'quoted'
    ? 'Fee shared before delivery'
    : (Number(order?.deliveryFee) > 0 ? money(order.deliveryFee) : 'Free');

  return (
    <div className="shop-page shop-two-col">
      <section className="shop-panel">
        <div className="shop-panel-head">
          <div>
            <h1>Find your order</h1>
          </div>
        </div>
        <p className="muted">
          Use the order reference from your confirmation page or receipt, plus the
          email address you entered at checkout.
        </p>

        <form className="shop-form-grid shop-track-form" onSubmit={submit}>
          <label className="field">
            <span className="field-label">Order reference</span>
            <input
              className="input"
              value={reference}
              onChange={(event) => setReference(event.target.value)}
              placeholder="SW-260101-AB12CD34"
              maxLength={40}
              autoComplete="off"
              required
            />
            {attempted && referenceError ? <span className="field-error" role="status">{referenceError}</span> : null}
          </label>
          <label className="field">
            <span className="field-label">Email used at checkout</span>
            <input
              className="input"
              type="email"
              value={email}
              onChange={(event) => setEmail(event.target.value)}
              placeholder="you@example.com"
              maxLength={160}
              autoComplete="email"
              required
            />
            {attempted && emailError ? <span className="field-error" role="status">{emailError}</span> : null}
          </label>
          <div className="shop-checkout-actions">
            <button type="submit" className="btn btn-primary" disabled={loading}>
              {loading ? 'Checking...' : 'Track order'}
            </button>
            {supportUrl && (
              <a className="btn btn-secondary" href={supportUrl} target="_blank" rel="noopener noreferrer">
                Contact support
              </a>
            )}
          </div>
        </form>

        {error && <div className="alert alert-error" role="alert">{error}</div>}
      </section>

      <aside className="shop-panel shop-summary">
        <h2>Order status</h2>
        {!order && <p className="muted">Your order details will appear here after a successful lookup.</p>}
        {order && (
          <>
            <div className="shop-track-head">
              <span className="shop-eyebrow">{order.reference}</span>
              <span className={`shop-track-status ${status.tone}`}>{status.label}</span>
            </div>
            <div className="shop-track-meta">
              <div><span>Placed</span><strong>{dateTime(order.createdAt)}</strong></div>
              {order.paidAt && <div><span>Paid</span><strong>{dateTime(order.paidAt)}</strong></div>}
              {order.receiptNo && <div><span>Receipt</span><strong>{order.receiptNo}</strong></div>}
              <div><span>Delivery</span><strong>{formatDeliveryLabel(order.deliveryOption)}</strong></div>
              {order.deliveryAddress && <div><span>Address</span><strong>{order.deliveryAddress}</strong></div>}
            </div>

            {order.message && <div className="alert alert-warn" role="status">Your payment went through. We are preparing your order and will contact you if anything needs attention.</div>}
            {order.deliveryFeeStatus === 'quoted' && (
              <div className="alert alert-warn" role="status">
                The delivery fee was not included in your payment. We will tell you the cost before delivery.
              </div>
            )}

            <div className="shop-preview-lines">
              {(order.lines || []).map((line) => (
                <div className="shop-preview-row" key={`${line.sku}-${line.size || ''}`}>
                  <span>
                    <strong>{line.qty} x {line.name}</strong>
                    <small>{line.size ? `Size: ${line.size}` : 'One size'} | {line.sku}</small>
                  </span>
                  <strong>{money(line.lineTotal)}</strong>
                </div>
              ))}
            </div>
            <div className="shop-summary-row">
              <span>Subtotal</span>
              <strong>{money(order.subtotal)}</strong>
            </div>
            <div className="shop-summary-row">
              <span>Delivery</span>
              <strong>{deliveryFeeText}</strong>
            </div>
            <div className="shop-summary-total">
              <span>{order.status === 'paid' ? 'Paid' : 'Total'}</span>
              <strong>{money(order.total)}</strong>
            </div>

            <div className="shop-checkout-actions">
              <a className="btn btn-secondary" href={`/shop/order/${encodeURIComponent(order.reference)}`}>
                Open confirmation
              </a>
            </div>
            {!order.paid && order.status !== 'failed' && (
              <p className="muted">Payment confirmation can take a few seconds. Please wait, then refresh this page.</p>
            )}
          </>
        )}
      </aside>
    </div>
  );
}
