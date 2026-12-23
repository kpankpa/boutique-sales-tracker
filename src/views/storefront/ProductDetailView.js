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

export default function ProductDetailView({ productId, initialDetail = null }) {
  const { addToCart, toggleWishlist, isWishlisted } = useStorefront();
  const [detail, setDetail] = useState(initialDetail);
  const [error, setError] = useState('');
  const [selectedId, setSelectedId] = useState(Number(productId));
  const [added, setAdded] = useState(false);
  const [imageFailed, setImageFailed] = useState(false);
  const [activeImage, setActiveImage] = useState(0);
  const opened = useRef('');

  useEffect(() => {
    if (initialDetail?.product && Number(initialDetail.product.id) === Number(productId)) {
      setDetail(initialDetail);
      setError('');
      setActiveImage(0);
      const requestedSize = new URLSearchParams(window.location.search).get('size');
      const requestedVariant = initialDetail.variants?.find((variant) => variant.size === requestedSize && variant.available)
        || initialDetail.variants?.find((variant) => variant.size === requestedSize);
      setSelectedId(requestedVariant?.id || initialDetail.product.id);
      return undefined;
    }

    let active = true;
    setDetail(null);
    setError('');
    setActiveImage(0);
    apiGet(`/shop/product?id=${encodeURIComponent(productId)}`)
      .then((data) => {
        if (!active) return;
        setDetail(data);
        const requestedSize = new URLSearchParams(window.location.search).get('size');
        const requestedVariant = data.variants?.find((variant) => variant.size === requestedSize && variant.available)
          || data.variants?.find((variant) => variant.size === requestedSize);
        setSelectedId(requestedVariant?.id || data.product?.id || Number(productId));
      })
      .catch((failure) => {
        if (active) setError(failure.message || 'This pair could not be loaded.');
      });
    return () => { active = false; };
  }, [initialDetail, productId]);

  const variants = useMemo(() => {
    const rows = detail?.variants?.length ? detail.variants : detail?.product ? [detail.product] : [];
    return dedupeBySize(rows);
  }, [detail]);
  const inStockVariant = variants.find((variant) => variant.available);
  const selected = variants.find((row) => row.id === selectedId)
    || variants.find((row) => row.size === detail?.product?.size)
    || detail?.product
    || null;
  // Present an in-stock size when the colourway has one, even if the link or
  // URL points at a sold-out size. Shoppers can still pick a sold-out size
  // explicitly with the size pills.
  const active = (selected && selected.available ? selected : inStockVariant) || selected || null;

  useEffect(() => {
    if (!active || !detail) return;
    const key = `${productId}:${active.id}`;
    if (opened.current === key) return;
    opened.current = key;
    trackShopEvent('product_open', {
      productId: active.id,
      category: active.category,
      meta: { sku: active.sku, source: 'detail' }
    });
  }, [detail, productId, active]);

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

  if (!detail || !active) {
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
  const saved = isWishlisted(active.id);
  const productImages = active.imageUrls?.length ? active.imageUrls : active.imageUrl ? [active.imageUrl] : [];
  const heroImage = productImages[Math.min(activeImage, Math.max(0, productImages.length - 1))];
  const heroPosition = active.imagePositions?.[activeImage] || { x: 50, y: 50 };
  const deliveryLabels = (detail.deliveryOptions || []).slice(0, 2)
    .map((option) => formatDeliveryLabel(option.label))
    .join(' · ');

  return (
    <div className="shop-page pdp-page">
      <nav className="pdp-breadcrumb" aria-label="Breadcrumb">
        <a href="/shop">Shop</a>
        <span aria-hidden="true">/</span>
        <span>{active.categoryLabel}</span>
        <span aria-hidden="true">/</span>
        <strong>{active.name}</strong>
      </nav>

      <div className="pdp-grid">
        <section className="pdp-media-panel">
          {heroImage && !imageFailed ? (
            <img src={heroImage} alt={`${active.name}${active.colorway ? ` in ${active.colorway}` : ''}`} style={{ objectPosition: `${heroPosition.x}% ${heroPosition.y}%` }} onError={() => setImageFailed(true)} />
          ) : (
            <div className="pdp-placeholder" aria-hidden="true">👟</div>
          )}
          <span className={`shop-stock${active.available ? '' : ' out'}`}>{stockLabel(active)}</span>
          <div className={`pdp-media-caption${productImages.length > 1 ? ' has-gallery' : ''}`}>
            <span>Sneakwise · Ghana</span>
            <small>Exact pair. Your selected size. Secure online checkout.</small>
          </div>
          {productImages.length > 1 && <div className="pdp-gallery-thumbs" aria-label="Product photos">
            {productImages.map((image, index) => <button key={`${image.slice(0, 40)}-${index}`} type="button" className={activeImage === index ? 'active' : ''} onClick={() => { setActiveImage(index); setImageFailed(false); }} aria-label={`Show product photo ${index + 1}`} aria-pressed={activeImage === index}>
              <img src={image} alt="" style={{ objectPosition: `${active.imagePositions?.[index]?.x ?? 50}% ${active.imagePositions?.[index]?.y ?? 50}%` }} loading="lazy" />
            </button>)}
          </div>}
        </section>

        <section className="pdp-detail-panel">
          <div className="pdp-heading">
            <span className="shop-eyebrow">{active.categoryLabel}</span>
            {active.brand && <span className="shop-product-brand">{active.brand}</span>}
            <h1>{active.name}</h1>
            <p className="pdp-lede">
              Choose your size, add the pair to your bag, and pay securely online.
            </p>
          </div>

          <div className="pdp-price-row">
            <strong className="pdp-price">{money(active.price)}</strong>
            <button
              type="button"
              className={`pdp-save${saved ? ' active' : ''}`}
              onClick={() => toggleWishlist(active.id)}
              aria-pressed={saved}
            >
              {saved ? '♥ Saved' : '♡ Save pair'}
            </button>
          </div>

            {active.colorway && <div className="pdp-section"><div className="pdp-section-label">Colorway</div><strong className="pdp-colorway-name">{active.colorway}</strong>
            {detail.colorways?.length > 0 && <div className="pdp-colorway-swatches" aria-label="Other colorways">
              {detail.colorways.map((colorway) => <a key={colorway.id} href={`/shop/product/${colorway.id}${active.size ? `?size=${encodeURIComponent(active.size)}` : ''}`} className="pdp-colorway-swatch" title={colorway.colorway} aria-label={`View colorway ${colorway.colorway}`}>
                {(colorway.imageUrls?.[0] || colorway.imageUrl) ? <img src={colorway.imageUrls?.[0] || colorway.imageUrl} alt="" style={{ objectPosition: `${colorway.imagePositions?.[0]?.x ?? 50}% ${colorway.imagePositions?.[0]?.y ?? 50}%` }} loading="lazy" /> : <span>{colorway.colorway.slice(0, 2).toUpperCase()}</span>}
                <small>{colorway.colorway}</small>
              </a>)}
            </div>}
          </div>}

          {variants.length > 1 && (
            <div className="pdp-section">
              <div className="pdp-section-label">Choose {active.sizeLabel || 'size'} <small>{variants.filter((variant) => variant.available).length} available</small></div>
              <div className="shop-size-pills" role="radiogroup" aria-label="Select size">
                {variants.map((variant) => (
                  <button
                    key={variant.id}
                    type="button"
                    role="radio"
                    aria-checked={variant.id === active.id}
                    className={`shop-size-pill${variant.id === active.id ? ' active' : ''}${!variant.available ? ' out' : ''}`}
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
              onClick={() => setAdded(addToCart(active))}
              disabled={!active.available}
            >
              {!active.available ? 'Sold out' : added ? 'Added to bag ✓' : 'Add to bag'}
            </button>
            <a className="btn btn-ghost" href="/shop/cart">View bag</a>
          </div>

          <div className="pdp-specs">
            <div><span>Style code</span><strong>{active.sku}</strong></div>
            <div><span>Category</span><strong>{active.categoryLabel}</strong></div>
            <div><span>{active.sizeLabel || 'Size'}</span><strong>{active.size || 'One size'}</strong></div>
            <div><span>Availability</span><strong>{stockLabel(active)}</strong></div>
          </div>

          <div className="shop-trust pdp-trust">
            <div><strong>Secure payment</strong><span>Pay by card or mobile money.</span></div>
            <div><strong>Stock confirmed</strong><span>Availability is checked before your order is completed.</span></div>
            <div><strong>Delivery and exchanges</strong><span>Review delivery and exchange terms before ordering.</span><a href="/shop/terms">Read store terms</a></div>
          </div>

          <div className="pdp-preferences">
            <span><small>Delivery options</small>{deliveryLabels || 'Selected at checkout'}</span>
            <span><small>Payment methods</small>Card or mobile money</span>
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
                    <img src={product.imageUrl} alt={product.name} style={{ objectPosition: `${product.imagePositions?.[0]?.x ?? 50}% ${product.imagePositions?.[0]?.y ?? 50}%` }} loading="lazy" />
                  ) : (
                    <span aria-hidden="true">👟</span>
                  )}
                  <small className={product.available ? '' : 'out'}>{stockLabel(product)}</small>
                </div>
                <div className="pdp-rec-body">
                  <span>{product.categoryLabel}</span>
                  <strong>{product.name}</strong>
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
