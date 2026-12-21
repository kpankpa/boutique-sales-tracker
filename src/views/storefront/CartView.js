'use client';

import { useStorefront } from './StorefrontProvider';
import { money } from '../../viewmodels/storefront/cartMath';
import BrandLoader from '../components/BrandLoader';

export default function CartView() {
  const { cart, subtotal, updateQty, removeFromCart, storageReady } = useStorefront();

  if (!storageReady) return <BrandLoader label="Loading your bag" />;

  if (cart.length === 0) {
    return (
      <section className="shop-panel shop-empty">
        <span className="shop-empty-icon" aria-hidden="true">
          <svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d="M6 8V6a6 6 0 1 1 12 0v2"/><path d="M3 8h18l-1 13H4L3 8Z"/></svg>
        </span>
        <h1>Your bag is empty</h1>
        <p>Add a pair you like and it will appear here.</p>
        <a className="btn btn-primary" href="/shop">Browse products</a>
      </section>
    );
  }

  return (
    <div className="shop-page shop-two-col">
      <section className="shop-panel">
        <div className="shop-panel-head">
          <div>
            <span className="shop-eyebrow">Your selection</span>
            <h1>Shopping bag</h1>
          </div>
          <span className="muted">{cart.length} {cart.length === 1 ? 'item' : 'items'}</span>
        </div>
        <div className="shop-lines">
          {cart.map((item) => (
            <article className="shop-line" key={item.key}>
              <div className="shop-line-media">
                {item.imageUrl ? <img src={item.imageUrl} alt="" /> : <span aria-hidden="true">SW</span>}
              </div>
              <div className="shop-line-info">
                <strong>{item.name}</strong>
                <span>{item.colorway ? `${item.colorway} · ` : ''}{item.size ? `${item.sizeLabel}: ${item.size}` : 'One size'}</span>
                <span className="muted">Style code: {item.sku}</span>
                <span className="muted">{money(item.price)} each</span>
              </div>
              <div className="shop-line-actions">
                <div className="shop-stepper" aria-label={`Quantity for ${item.name}`}>
                  <button
                    type="button"
                    onClick={() => updateQty(item.key, item.qty - 1)}
                    aria-label={`Remove one ${item.name}`}
                  >
                    -
                  </button>
                  <span>{item.qty}</span>
                  <button
                    type="button"
                    onClick={() => updateQty(item.key, item.qty + 1)}
                    disabled={item.qty >= item.units}
                    aria-label={`Add one ${item.name}`}
                  >
                    +
                  </button>
                </div>
                <strong>{money(item.price * item.qty)}</strong>
                <button type="button" className="shop-remove" onClick={() => removeFromCart(item.key)}>
                  Remove
                </button>
              </div>
            </article>
          ))}
        </div>
      </section>

      <aside className="shop-panel shop-summary">
        <h2>Order summary</h2>
        <div className="shop-summary-row">
          <span>Subtotal</span>
          <strong>{money(subtotal)}</strong>
        </div>
        <div className="shop-summary-row">
          <span>Delivery</span>
          <span>Calculated at checkout</span>
        </div>
        <div className="shop-summary-total">
          <span>Total</span>
          <strong>{money(subtotal)}</strong>
        </div>

        <a className="btn btn-primary shop-checkout-link" href="/shop/checkout">
          Continue to secure checkout
        </a>
        <p className="muted">
          Pay securely by card or mobile money. Some delivery fees are fixed. For other delivery options, we will tell you the fee before delivery.
        </p>
      </aside>
    </div>
  );
}
