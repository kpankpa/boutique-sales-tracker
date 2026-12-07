'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { apiGet } from '../../viewmodels/api';
import { useStorefront } from './StorefrontProvider';
import { trackShopEvent } from '../../viewmodels/storefront/analytics';
import { money } from '../../viewmodels/storefront/cartMath';
import { dedupeBySize } from '../../viewmodels/storefront/groupProducts';
import { formatDeliveryLabel } from '../format';
import BrandLoader from '../components/BrandLoader';

function stockLabel(product) {
  if (!product?.available) return 'Sold out';
  return product.units <= 3 ? `Only ${product.units} left` : 'Available';
}

export default function ProductDetailView({ productId }) {
  const { addToCart, toggleWishlist, isWishlisted } = useStorefront();
  const [detail, setDetail] = useState(null);
  const [error, setError] = useState('');
  const [selectedId, setSelectedId] = useState(Number(productId));
  const [added, setAdded] = useState(false);
  const [imageFailed, setImageFailed] = useState(false);
  const opened = useRef('');

  useEffect(() => {
    let active = true;
    setDetail(null);
    setError('');
    apiGet(`/shop/product?id=${encodeURIComponent(productId)}`)
      .then((data) => {
        if (!active) return;
        setDetail(data);
        setSelectedId(data.product?.id || Number(productId));
      })
      .catch((failure) => {
        if (active) setError(failure.message || 'This pair could not be loaded.');
      });
    return () => { active = false; };
  }, [productId]);

  const variants = useMemo(() => {
    const rows = detail?.variants?.length ? detail.variants : detail?.product ? [detail.product] : [];
    return dedupeBySize(rows);
  }, [detail]);
  const selected = variants.find((row) => row.id === selectedId)
    || variants.find((row) => row.size === detail?.product?.size)
    || detail?.product
    || null;

  useEffect(() => {
    if (!selected || !detail) return;
    const key = `${productId}:${selected.id}`;
    if (opened.current === key) return;
    opened.current = key;
    trackShopEvent('product_open', {
      productId: selected.id,
      category: selected.category,
      meta: { sku: selected.sku, source: 'detail' }
    });
  }, [detail, productId, selected]);

  useEffect(() => {
    if (!added) return undefined;
    const timer = window.setTimeout(() => setAdded(false), 1600);
    return () => window.clearTimeout(timer);
  }, [added]);

  const trackRecommendation = (product) => {
    trackShopEvent('product_open', {
      productId: product.id,
      category: product.category,
      meta: { sku: product.sku, source: 'recommendation' }
    });
  };

  if (!detail || !selected) {
    if (!error) return <BrandLoader label="Loading product details" />;
    return (
      <section className="shop-panel shop-empty pdp-empty">
        <span className="shop-empty-icon" aria-hidden="true">👟</span>
        <h1>{error ? 'Product not found' : 'Loading product...'}</h1>
        <p>{error || 'Please wait while we load the latest product details.'}</p>
        <a className="btn btn-primary" href="/shop">Back to shop</a>
      </section>
    );
  }

  const guide = detail.sizeGuide;
  const saved = isWishlisted(selected.id);
  const deliveryLabels = (detail.deliveryOptions || []).slice(0, 2)
    .map((option) => formatDeliveryLabel(option.label))
    .join(' · ');

  return (
    <div className="shop-page pdp-page">
      <nav className="pdp-breadcrumb" aria-label="Breadcrumb">
        <a href="/shop">Shop</a>
        <span aria-hidden="true">/</span>
        <span>{selected.categoryLabel}</span>
        <span aria-hidden="true">/</span>
        <strong>{selected.name}</strong>
      </nav>

      <div className="pdp-grid">
        <section className="pdp-media-panel">
          {selected.imageUrl && !imageFailed ? (
            <img src={selected.imageUrl} alt={selected.name} onError={() => setImageFailed(true)} />
          ) : (
            <div className="pdp-placeholder" aria-hidden="true">👟</div>
          )}
          <span className={`shop-stock${selected.available ? '' : ' out'}`}>{stockLabel(selected)}</span>
          <div className="pdp-media-caption">
            <span>Sneakwise · Ghana</span>
            <small>Exact pair. Your selected size. Secure online checkout.</small>
          </div>
        </section>

        <section className="pdp-detail-panel">
          <div className="pdp-heading">
            <span className="shop-eyebrow">{selected.categoryLabel}</span>
            <h1>{selected.name}</h1>
            <p className="pdp-lede">
              Choose your size, add the pair to your bag, and pay securely online.
            </p>
          </div>

          <div className="pdp-price-row">
            <strong className="pdp-price">{money(selected.price)}</strong>
            <button
              type="button"
              className={`pdp-save${saved ? ' active' : ''}`}
              onClick={() => toggleWishlist(selected.id)}
              aria-pressed={saved}
            >
              {saved ? '♥ Saved' : '♡ Save pair'}
            </button>
          </div>

          {variants.length > 1 && (
            <div className="pdp-section">
              <div className="pdp-section-label">Choose {selected.sizeLabel || 'size'}</div>
              <div className="shop-size-pills" role="radiogroup" aria-label="Select size">
                {variants.map((variant) => (
                  <button
                    key={variant.id}
                    type="button"
                    role="radio"
                    aria-checked={variant.id === selected.id}
                    className={`shop-size-pill${variant.id === selected.id ? ' active' : ''}${!variant.available ? ' out' : ''}`}
                    disabled={!variant.available}
                    onClick={() => setSelectedId(variant.id)}
                  >
                    <span>{variant.size || 'One size'}</span>
                    {!variant.available && <small>Sold out</small>}
                  </button>
                ))}
              </div>
            </div>
          )}

          <div className="pdp-actions">
            <button
              type="button"
              className="btn btn-primary"
              onClick={() => setAdded(addToCart(selected))}
              disabled={!selected.available}
            >
              {!selected.available ? 'Sold out' : added ? 'Added to bag ✓' : 'Add to bag'}
            </button>
            <a className="btn btn-ghost" href="/shop/cart">View bag</a>
          </div>

          <div className="pdp-specs">
            <div><span>Style code</span><strong>{selected.sku}</strong></div>
            <div><span>Category</span><strong>{selected.categoryLabel}</strong></div>
            <div><span>{selected.sizeLabel || 'Size'}</span><strong>{selected.size || 'One size'}</strong></div>
            <div><span>Availability</span><strong>{stockLabel(selected)}</strong></div>
          </div>

          <div className="shop-trust pdp-trust">
            <div><strong>Secure payment</strong><span>Pay by card, mobile money, or bank transfer.</span></div>
            <div><strong>Stock confirmed</strong><span>Availability is checked before your order is completed.</span></div>
            <div><strong>Clear delivery fees</strong><span>Delivery options and fees are shown at checkout.</span></div>
          </div>

          <div className="pdp-preferences">
            <span><small>Delivery options</small>{deliveryLabels || 'Selected at checkout'}</span>
            <span><small>Payment methods</small>Card, mobile money, or bank transfer</span>
          </div>

          {guide?.rows?.length ? (
            <details className="shop-size-guide pdp-guide" onToggle={(event) => {
              if (event.currentTarget.open) {
                trackShopEvent('size_guide_open', {
                  productId: selected.id,
                  category: selected.category,
                  meta: { sku: selected.sku, source: 'detail' }
                });
              }
            }}>
              <summary>{guide.title || 'Sneaker size guide'}</summary>
              <p className="muted">{guide.note}</p>
              <div className="shop-size-guide-table">
                <table>
                  <thead><tr>{(guide.columns || []).map((column) => <th key={column}>{column}</th>)}</tr></thead>
                  <tbody>
                    {guide.rows.map((row, index) => (
                      <tr key={index}>{row.map((cell, cellIndex) => <td key={cellIndex}>{cell}</td>)}</tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </details>
          ) : null}
        </section>
      </div>

      {detail.recommendations?.length ? (
        <section className="pdp-recommendations">
          <div className="pdp-section-head">
            <div>
              <span className="shop-eyebrow">More pairs</span>
              <h2>You may also like</h2>
            </div>
            <a href="/shop">View all products</a>
          </div>
          <div className="pdp-rec-grid">
            {detail.recommendations.map((product) => (
              <a
                key={product.id}
                className="pdp-rec-card"
                href={`/shop/product/${product.id}`}
                onClick={() => trackRecommendation(product)}
              >
                <div className="pdp-rec-media">
                  {product.imageUrl ? (
                    <img src={product.imageUrl} alt={product.name} loading="lazy" />
                  ) : (
                    <span aria-hidden="true">👟</span>
                  )}
                  <small className={product.available ? '' : 'out'}>{stockLabel(product)}</small>
                </div>
                <div className="pdp-rec-body">
                  <span>{product.categoryLabel}</span>
                  <strong>{product.name}</strong>
                  <small>{product.size ? `${product.sizeLabel}: ${product.size}` : 'One size'}</small>
                  <div><b>{money(product.price)}</b><span>View product</span></div>
                </div>
              </a>
            ))}
          </div>
        </section>
      ) : null}
    </div>
  );
}
