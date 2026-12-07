'use client';

import { useEffect, useMemo, useState } from 'react';
import { useStorefront } from './StorefrontProvider';
import { money } from '../../viewmodels/storefront/cartMath';
import { variantsForProduct } from '../../viewmodels/storefront/groupProducts';
import { trackShopEvent } from '../../viewmodels/storefront/analytics';

export default function ProductDetailDrawer({ product, onClose }) {
  const { catalog, addToCart } = useStorefront();
  const [imageFailed, setImageFailed] = useState(false);
  const [added, setAdded] = useState(false);

  const variants = useMemo(
    () => variantsForProduct(catalog.products, product),
    [catalog.products, product]
  );

  const [selectedId, setSelectedId] = useState(product.id);
  useEffect(() => { setSelectedId(product.id); }, [product.id]);
  const selected = variants.find((row) => row.id === selectedId)
    || variants.find((row) => row.size === product.size)
    || product;

  useEffect(() => { setImageFailed(false); }, [selected.imageUrl]);

  useEffect(() => {
    trackShopEvent('product_open', {
      productId: selected.id,
      category: selected.category,
      meta: { sku: selected.sku, source: 'drawer' }
    });
  }, [selected.id, selected.category, selected.sku]);

  useEffect(() => {
    const onKey = (event) => { if (event.key === 'Escape') onClose(); };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [onClose]);

  useEffect(() => {
    if (!added) return undefined;
    const timer = window.setTimeout(() => setAdded(false), 1600);
    return () => window.clearTimeout(timer);
  }, [added]);

  const stockLabel = !selected.available
    ? 'Sold out'
    : selected.units <= 3
      ? `Only ${selected.units} left`
      : 'Available';

  return (
    <div className="shop-drawer-backdrop" role="presentation" onClick={onClose}>
      <aside className="shop-drawer" role="dialog" aria-modal="true" aria-label={selected.name} onClick={(event) => event.stopPropagation()}>
        <button type="button" className="shop-drawer-close" onClick={onClose} aria-label="Close">×</button>
        <div className="shop-drawer-media">
          {selected.imageUrl && !imageFailed ? (
            <img src={selected.imageUrl} alt={selected.name} onError={() => setImageFailed(true)} />
          ) : (
            <div className="shop-product-placeholder" aria-hidden="true">👟</div>
          )}
          <span className={`shop-stock${selected.available ? '' : ' out'}`}>{stockLabel}</span>
        </div>

        <div className="shop-drawer-body">
          <span className="shop-eyebrow">{selected.categoryLabel}</span>
          <h2>{selected.name}</h2>
          <div className="shop-drawer-price-row">
            <strong className="shop-drawer-price">{money(selected.price)}</strong>
            <span className="shop-product-code">{selected.sku}</span>
          </div>

          {variants.length > 1 && (
            <div className="shop-drawer-section">
              <div className="shop-drawer-label">Select {selected.sizeLabel || 'size'}</div>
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

          <div className="shop-drawer-actions">
            <button
              type="button"
              className="btn btn-primary"
              onClick={() => setAdded(addToCart(selected))}
              disabled={!selected.available}
            >
              {!selected.available ? 'Sold out' : added ? 'Added ✓' : 'Add to bag'}
            </button>
          </div>

          <a className="pdp-full-link" href={`/shop/product/${selected.id}`}>
            View full details
          </a>

          <div className="shop-drawer-section shop-trust">
            <div><strong>No account required</strong><span>Check out quickly as a guest.</span></div>
            <div><strong>Secure payment</strong><span>Pay by card, mobile money, or bank transfer.</span></div>
            <div><strong>Stock confirmed</strong><span>Availability is checked before your order is completed.</span></div>
          </div>

          {catalog.sizeGuide?.rows?.length ? (
            <details className="shop-size-guide" onToggle={(event) => {
              if (event.currentTarget.open) trackShopEvent('size_guide_open', { productId: selected.id, category: selected.category, meta: { sku: selected.sku } });
            }}>
              <summary>{catalog.sizeGuide.title || 'Size guide'}</summary>
              <p className="muted">{catalog.sizeGuide.note}</p>
              <div className="shop-size-guide-table">
                <table>
                  <thead><tr>{(catalog.sizeGuide.columns || []).map((col) => <th key={col}>{col}</th>)}</tr></thead>
                  <tbody>
                    {catalog.sizeGuide.rows.map((row, index) => (
                      <tr key={index}>{row.map((cell, cellIndex) => <td key={cellIndex}>{cell}</td>)}</tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </details>
          ) : null}
        </div>
      </aside>
    </div>
  );
}
