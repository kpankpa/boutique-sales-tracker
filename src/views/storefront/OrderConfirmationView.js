'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { apiGet } from '../../viewmodels/api';
import { useStorefront } from './StorefrontProvider';
import { money } from '../../viewmodels/storefront/cartMath';
import { formatDeliveryLabel } from '../format';
import { buildWhatsappUrl, generalSupportMessage } from '../../viewmodels/storefront/support';

export default function OrderConfirmationView({ reference }) {
  const { catalog, clearCart } = useStorefront();
  const [order, setOrder] = useState(null);
  const [status, setStatus] = useState('checking');
  const [error, setError] = useState('');
  const [pollAttempts, setPollAttempts] = useState(0);
  const cleared = useRef(false);
  const verificationBusy = useRef(false);

  const verify = useCallback(async ({ silent = false } = {}) => {
    if (!reference) {
      setStatus('error');
      setError('This order link is missing its reference.');
      return;
    }
    if (verificationBusy.current) return;
    verificationBusy.current = true;
    if (!silent) setStatus('checking');
    setError('');
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 20000);
    try {
      const result = await apiGet(`/shop/checkout/verify?reference=${encodeURIComponent(reference)}`, { signal: controller.signal });
      setOrder(result);
      if (result.paid) {
        setStatus('paid');
        if (!cleared.current) {
          cleared.current = true;
          clearCart();
        }
      } else {
        setStatus(result.status === 'failed' ? 'failed' : 'pending');
      }
    } catch (failure) {
      setStatus('error');
      setError(failure.name === 'AbortError'
        ? 'This is taking longer than expected. Check your order again in a moment.'
        : (failure.message || 'We could not confirm this payment yet.'));
    } finally {
      clearTimeout(timeout);
      verificationBusy.current = false;
    }
  }, [reference, clearCart]);

  useEffect(() => { verify(); }, [verify]);

  // Paystack usually calls the webhook within seconds, but mobile-money
  // confirmations can lag. Poll a few times while the order is pending, then
  // leave the manual "Check again" button for the shopper.
  useEffect(() => {
    if (status !== 'pending' || pollAttempts >= 8) return undefined;
    const timer = setTimeout(() => {
      setPollAttempts((current) => current + 1);
      verify({ silent: true });
    }, 5000);
    return () => clearTimeout(timer);
  }, [status, pollAttempts, verify]);

  const supportUrl = buildWhatsappUrl(
    catalog.whatsappNumber,
    `${generalSupportMessage(catalog.companyName)} Reference: ${reference || 'n/a'}.`
  );

  const lines = order?.lines || [];
  const pollTimedOut = status === 'pending' && pollAttempts >= 8;
  const deliveryQuoted = order?.deliveryFeeStatus === 'quoted' || (Number(order?.deliveryFee) === 0 && order?.deliveryFeeStatus === 'quoted');
  const deliveryFeeText = order?.deliveryFeeStatus === 'quoted'
    ? 'Fee shared before delivery'
    : (Number(order?.deliveryFee) > 0 ? money(order.deliveryFee) : 'Free');

  return (
    <div className="shop-page">
      <section className="shop-panel shop-order-panel">
        {status === 'checking' && (
          <>
            <span className="shop-empty-icon" aria-hidden="true">...</span>
            <h1>Confirming your payment</h1>
            <p className="muted">Please keep this page open. This usually takes a few seconds.</p>
          </>
        )}

        {status === 'paid' && (
          <>
            <span className="shop-empty-icon" aria-hidden="true">
              <svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><circle cx="12" cy="12" r="9"/><path d="m8 12 3 3 5-6"/></svg>
            </span>
            <span className="shop-eyebrow">Payment received</span>
            <h1>Thank you, {order.customerName?.split(' ')[0] || 'friend'}.</h1>
            <p className="muted">
              Your order is confirmed. We will prepare it for {formatDeliveryLabel(order.deliveryOption || 'delivery').toLowerCase()}.
            </p>
            {order.receiptNo && (
              <div className="shop-order-receipt">
                <span>Receipt</span>
                <strong>{order.receiptNo}</strong>
              </div>
            )}
            <div className="shop-order-meta">
              <div><span>Order reference</span><strong>{order.reference}</strong></div>
              <div>
                <span>Payment</span>
                <strong>
                  {order.paymentChannel && !String(order.paymentChannel).toLowerCase().startsWith('paystack')
                    ? String(order.paymentChannel).replace(/_/g, ' ')
                    : 'Online payment'}
                </strong>
              </div>
              <div><span>Delivery</span><strong>{formatDeliveryLabel(order.deliveryOption)}</strong></div>
              {order.deliveryAddress && (
                <div><span>Deliver to</span><strong>{order.deliveryAddress}</strong></div>
              )}
            </div>
            {order.message && (
              <div className="alert alert-warn" role="status">Your payment went through. We are preparing your order and will contact you if anything needs attention.</div>
            )}
            {order.deliveryFeeStatus === 'quoted' && !order.message && (
              <div className="alert alert-warn" role="status">
                The delivery fee was not included in your payment. We will tell you the cost before delivery.
              </div>
            )}
            <div className="shop-preview-lines">
              {lines.map((line) => (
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
              <span>Paid</span>
              <strong>{money(order.total)}</strong>
            </div>
            <p className="muted">
              A payment receipt has been sent to your email. Keep your order reference for support or tracking.
            </p>
            <div className="shop-checkout-actions">
              <a className="btn btn-primary" href="/shop">Continue shopping</a>
              <a className="btn btn-secondary" href={`/shop/track?reference=${encodeURIComponent(order.reference)}`}>
                Track this order
              </a>
              {supportUrl && (
                <a className="btn btn-ghost" href={supportUrl} target="_blank" rel="noopener noreferrer">
                  Contact us
                </a>
              )}
            </div>
          </>
        )}

        {(status === 'pending' || status === 'failed') && (
          <>
            <span className="shop-empty-icon" aria-hidden="true">...</span>
            <h1>{status === 'failed' ? 'Payment not completed' : (pollTimedOut ? 'Payment is taking longer than usual' : 'Payment is still confirming')}</h1>
            <p className="muted">
              {status === 'failed'
                ? 'Your payment did not go through. If money was taken from your account, please wait a few minutes and check again before trying another payment.'
                : (pollTimedOut
                  ? 'We have not received a final update yet. Do not pay again if money was taken. Use Check again or track this order later with your order reference.'
                  : 'We are still checking your payment. If you were charged, the update may take a few minutes to arrive.')}
            </p>
            <div className="shop-order-meta">
              <div><span>Order reference</span><strong>{reference || '-'}</strong></div>
              {order?.total ? <div><span>Order total</span><strong>{money(order.total)}</strong></div> : null}
            </div>
            <div className="shop-checkout-actions">
              <button type="button" className="btn btn-primary" onClick={() => verify()}>Check again</button>
              {pollTimedOut && <a className="btn btn-ghost" href={`/shop/track?reference=${encodeURIComponent(reference)}`}>Track this order</a>}
              <a className="btn btn-secondary" href="/shop/cart">Back to bag</a>
              {supportUrl && (
                <a className="btn btn-ghost" href={supportUrl} target="_blank" rel="noopener noreferrer">
                  Contact us
                </a>
              )}
            </div>
          </>
        )}

        {status === 'error' && (
          <>
            <span className="shop-empty-icon" aria-hidden="true">!</span>
            <h1>We could not confirm this order</h1>
            <p className="muted">{error}</p>
            <div className="shop-checkout-actions">
              <button type="button" className="btn btn-primary" onClick={() => verify()}>Try again</button>
              <a className="btn btn-secondary" href="/shop">Back to shop</a>
              {supportUrl && (
                <a className="btn btn-ghost" href={supportUrl} target="_blank" rel="noopener noreferrer">
                  Contact us
                </a>
              )}
            </div>
          </>
        )}
      </section>
    </div>
  );
}
