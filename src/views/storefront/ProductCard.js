'use client';

import { useEffect, useRef, useState } from 'react';
import { useStorefront } from './StorefrontProvider';
import ProductDetailDrawer from './ProductDetailDrawer';
import { money } from '../../viewmodels/storefront/cartMath';

export default function ProductCard({ group }) {
  const { addToCart, toggleWishlist, isWishlisted } = useStorefront();
  const variants = group.variants;
  const defaultVariant = group.primary || variants[0];
  const [selectedId, setSelectedId] = useState(defaultVariant?.id);
  const [added, setAdded] = useState(false);
  const [imageFailed, setImageFailed] = useState(false);
  const [detailsOpen, setDetailsOpen] = useState(false);
  const sizePickerRef = useRef(null);
  const [sizeScroll, setSizeScroll] = useState({ hasOverflow: false, canScrollForward: false });

  const selected = variants.find((variant) => variant.id === selectedId) || defaultVariant;

  // Reset the chosen size when the card is reused for a different style.
  useEffect(() => {
    setSelectedId((group.availableVariants[0] || group.variants[0])?.id);
  }, [group.key]);

  useEffect(() => {
    const element = sizePickerRef.current;
    if (!element) return undefined;

    const updateScrollState = () => {
      const hasOverflow = element.scrollWidth > element.clientWidth + 1;
      const canScrollForward = element.scrollLeft + element.clientWidth < element.scrollWidth - 1;
      setSizeScroll((current) => (
        current.hasOverflow === hasOverflow && current.canScrollForward === canScrollForward
          ? current
          : { hasOverflow, canScrollForward }
      ));
    };

    element.scrollLeft = 0;
    updateScrollState();
    element.addEventListener('scroll', updateScrollState, { passive: true });
    window.addEventListener('resize', updateScrollState);

    const resizeObserver = typeof ResizeObserver === 'undefined'
      ? null
      : new ResizeObserver(updateScrollState);
    resizeObserver?.observe(element);

    return () => {
      element.removeEventListener('scroll', updateScrollState);
      window.removeEventListener('resize', updateScrollState);
      resizeObserver?.disconnect();
    };
  }, [group.key, variants.length]);

  const imageUrl = selected?.imageUrl || group.imageUrl;
  useEffect(() => { setImageFailed(false); }, [imageUrl]);

  useEffect(() => {
    if (!added) return undefined;
    const timer = window.setTimeout(() => setAdded(false), 1600);
    return () => window.clearTimeout(timer);
  }, [added]);

  if (!selected) return null;

  const savedIds = variants.filter((variant) => isWishlisted(variant.id)).map((variant) => variant.id);
  const saved = savedIds.length > 0;
  const toggleSaved = () => {
    if (saved) {
      savedIds.forEach((id) => toggleWishlist(id));
      return;
    }
    // A wishlist entry is per style, so save every size that belongs to it.
    variants.forEach((variant) => toggleWishlist(variant.id));
  };

  const stockLabel = !selected.available
    ? 'Sold out'
    : selected.units <= 3
      ? `Only ${selected.units} left`
      : 'Available';

  const scrollSizes = () => {
    const element = sizePickerRef.current;
    if (!element) return;
    const direction = sizeScroll.canScrollForward ? 1 : -1;
    element.scrollBy({
      left: direction * Math.max(element.clientWidth * 0.75, 120),
      behavior: 'smooth'
    });
  };

  const priceRange = group.minPrice !== group.maxPrice
    ? `${money(group.minPrice)} - ${money(group.maxPrice)}`
    : null;

  return (
    <>
      <article className="shop-product">
        <div className="shop-product-media">
          {imageUrl && !imageFailed ? (
            <img src={imageUrl} alt={group.name} onError={() => setImageFailed(true)} />
          ) : (
            <div className="shop-product-placeholder" aria-hidden="true">👟</div>
          )}
          <button
            type="button"
            className="shop-media-open"
            onClick={() => setDetailsOpen(true)}
            aria-label={`View ${group.name} details and size guide`}
          >
            <span>Quick view</span>
          </button>
          <button
            type="button"
            className={`shop-heart${saved ? ' active' : ''}`}
            onClick={toggleSaved}
            aria-label={saved ? `Remove ${group.name} from wishlist` : `Save ${group.name} to wishlist`}
            aria-pressed={saved}
          >
            {saved ? '♥' : '♡'}
          </button>
          <span className={`shop-stock${selected.available ? '' : ' out'}`}>{stockLabel}</span>
          {!selected.available && <span className="shop-badge shop-badge-top shop-badge-sold">Sold out</span>}
          {group.featured && <span className="shop-badge shop-badge-top-right shop-badge-featured">Featured</span>}
        </div>

        <div className="shop-product-body">
          <span className="shop-category">{group.categoryLabel}</span>
          <h3><a href={`/shop/product/${selected.id}`}>{group.name}</a></h3>
          {priceRange && <span className="shop-price-range">{priceRange}</span>}

          <div className="shop-card-sizes">
            <div className="shop-card-size-heading">
              <span className="shop-card-size-label">
                {group.sizeLabel || 'Size'}
                {selected.size && <strong>{selected.size}</strong>}
              </span>
              {sizeScroll.hasOverflow && (
                <button
                  type="button"
                  className={`shop-size-scroll-hint${sizeScroll.canScrollForward ? '' : ' back'}`}
                  onClick={scrollSizes}
                  aria-label={sizeScroll.canScrollForward ? 'Scroll to more sizes' : 'Scroll to earlier sizes'}
                >
                  <span>{sizeScroll.canScrollForward ? 'More sizes' : 'Earlier sizes'}</span>
                  <span className="shop-size-scroll-arrow" aria-hidden="true">
                    {sizeScroll.canScrollForward ? '→' : '←'}
                  </span>
                </button>
              )}
            </div>
            <div ref={sizePickerRef} className="shop-size-pills shop-size-pills-card" role="radiogroup" aria-label={`Select ${group.sizeLabel || 'size'} for ${group.name}`}>
              {variants.map((variant) => (
                <button
                  key={variant.id}
                  type="button"
                  role="radio"
                  aria-checked={variant.id === selected.id}
                  aria-label={`${variant.size || 'One size'}${variant.available ? '' : ', sold out'}`}
                  title={variant.available ? undefined : 'Sold out'}
                  className={`shop-size-pill shop-size-pill-card${variant.id === selected.id ? ' active' : ''}${variant.available ? '' : ' out'}`}
                  disabled={!variant.available}
                  onClick={() => setSelectedId(variant.id)}
                >
                  {variant.size || 'One'}
                </button>
              ))}
            </div>
          </div>

          <div className="shop-product-foot">
            <strong>{money(selected.price)}</strong>
            <span className="shop-product-code">{selected.sku}</span>
          </div>

          <div className="shop-product-actions">
            <button
              type="button"
              className="btn btn-primary shop-add"
              onClick={() => setAdded(addToCart(selected))}
              disabled={!selected.available}
            >
              {!selected.available ? 'Size sold out' : added ? 'Added ✓' : 'Add to bag'}
            </button>
          </div>
        </div>
      </article>
      {detailsOpen && <ProductDetailDrawer product={selected} onClose={() => setDetailsOpen(false)} />}
    </>
  );
}
