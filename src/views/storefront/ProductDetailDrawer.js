'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { useStorefront } from './StorefrontProvider';
import { money } from '../../viewmodels/storefront/cartMath';
import { groupProductModels, groupProducts, normalizeProductName, variantsForProduct } from '../../viewmodels/storefront/groupProducts';
import { trackShopEvent } from '../../viewmodels/storefront/analytics';

export default function ProductDetailDrawer({ product, onClose }) {
  const { catalog, addToCart } = useStorefront();
  const [imageFailed, setImageFailed] = useState(false);
  const [added, setAdded] = useState(false);
  const [activeProduct, setActiveProduct] = useState(product);
  const [activeImage, setActiveImage] = useState(0);
  const drawerRef = useRef(null);
  const closeButtonRef = useRef(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  const variants = useMemo(
    () => variantsForProduct(catalog.products, activeProduct),
    [catalog.products, activeProduct]
  );

  const [selectedId, setSelectedId] = useState(product.id);
  useEffect(() => { setActiveProduct(product); setSelectedId(product.id); setActiveImage(0); }, [product.id]);
  const selected = variants.find((row) => row.id === selectedId)
    || variants.find((row) => row.size === activeProduct.size)
    || activeProduct;

  const modelKey = `${String(activeProduct.category || '')}::${normalizeProductName(activeProduct.brand)}::${normalizeProductName(activeProduct.name)}`;
  const colorways = useMemo(() => groupProductModels(groupProducts(catalog.products))
    .find((entry) => entry.key === modelKey)?.colorways || [], [catalog.products, modelKey]);
  const productImages = selected.imageUrls?.length ? selected.imageUrls : selected.imageUrl ? [selected.imageUrl] : [];
  const heroImage = productImages[Math.min(activeImage, Math.max(0, productImages.length - 1))];
  const heroPosition = selected.imagePositions?.[activeImage] || { x: 50, y: 50 };

  const selectColorway = (group) => {
    const sameSize = group.variants.find((variant) => variant.size === selected?.size && variant.available);
    const next = sameSize || group.availableVariants[0] || group.variants[0];
    if (!next) return;
    setActiveProduct(next);
    setSelectedId(next.id);
    setActiveImage(0);
    setImageFailed(false);
    setAdded(false);
  };

  useEffect(() => { setImageFailed(false); setActiveImage(0); }, [selected.id]);

  useEffect(() => {
    trackShopEvent('product_open', {
      productId: selected.id,
      category: selected.category,
      meta: { sku: selected.sku, source: 'drawer' }
    });
  }, [selected.id, selected.category, selected.sku]);

  useEffect(() => {
    const previousFocus = document.activeElement;
    closeButtonRef.current?.focus();
    const onKey = (event) => {
      if (event.key === 'Escape') {
        onCloseRef.current();
        return;
      }
      if (event.key !== 'Tab') return;
      const focusable = [...(drawerRef.current?.querySelectorAll(
        'a[href], button:not(:disabled), input:not(:disabled), select:not(:disabled), textarea:not(:disabled), [tabindex]:not([tabindex="-1"])'
      ) || [])].filter((element) => !element.hasAttribute('hidden'));
      if (!focusable.length) return;
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    };
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('keydown', onKey);
      if (previousFocus instanceof HTMLElement && previousFocus.isConnected) previousFocus.focus();
    };
  }, [product.id]);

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
      <aside ref={drawerRef} className="shop-drawer" role="dialog" aria-modal="true" aria-label={selected.name} onClick={(event) => event.stopPropagation()}>
        <button ref={closeButtonRef} type="button" className="shop-drawer-close" onClick={() => onCloseRef.current()} aria-label="Close">×</button>
        <div className="shop-drawer-media">
          {heroImage && !imageFailed ? (
            <img src={heroImage} alt={`${selected.name}${selected.colorway ? ` in ${selected.colorway}` : ''}`} style={{ objectPosition: `${heroPosition.x}% ${heroPosition.y}%` }} onError={() => setImageFailed(true)} />
          ) : (
            <div className="shop-product-placeholder" aria-hidden="true">👟</div>
          )}
          <span className={`shop-stock${selected.available ? '' : ' out'}`}>{stockLabel}</span>
          {productImages.length > 1 && <div className="shop-drawer-gallery" aria-label="Product photos">
            {productImages.map((image, index) => <button key={`${index}-${image.slice(0, 35)}`} type="button" className={activeImage === index ? 'active' : ''} onClick={() => { setActiveImage(index); setImageFailed(false); }} aria-label={`Show product photo ${index + 1}`} aria-pressed={activeImage === index}><img src={image} alt="" style={{ objectPosition: `${selected.imagePositions?.[index]?.x ?? 50}% ${selected.imagePositions?.[index]?.y ?? 50}%` }} loading="lazy" /></button>)}
          </div>}
        </div>

        <div className="shop-drawer-body">
          <span className="shop-eyebrow">{selected.categoryLabel}</span>
          <h2>{selected.name}</h2>
          {selected.colorway && <p className="shop-colorway">{selected.colorway}</p>}
          {colorways.filter((entry) => entry.colorway).length > 1 && <div className="shop-drawer-colorways" role="group" aria-label="Choose a colourway">
            {colorways.filter((entry) => entry.colorway).map((entry) => {
              const active = entry.colorway === selected.colorway;
              const photo = entry.imageUrl || entry.primary?.imageUrls?.[0] || '';
              return <button key={entry.key} type="button" className={active ? 'active' : ''} onClick={() => selectColorway(entry)} aria-label={`Select ${entry.colorway}${entry.anyAvailable ? '' : ', sold out'}`} aria-pressed={active} title={entry.colorway}>
                {photo ? <img src={photo} alt="" style={{ objectPosition: `${entry.primary?.imagePositions?.[0]?.x ?? 50}% ${entry.primary?.imagePositions?.[0]?.y ?? 50}%` }} loading="lazy" /> : <span>{entry.colorway.slice(0, 2).toUpperCase()}</span>}
                <small>{entry.colorway}</small>
              </button>;
            })}
          </div>}
          <div className="shop-drawer-price-row">
            <strong className="shop-drawer-price">{money(selected.price)}</strong>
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

          <p className="shop-drawer-trust">Secure checkout · Live stock check before payment</p>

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
