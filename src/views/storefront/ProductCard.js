'use client';

import { useEffect, useRef, useState } from 'react';
import { useStorefront } from './StorefrontProvider';
import ProductDetailDrawer from './ProductDetailDrawer';
import { money } from '../../viewmodels/storefront/cartMath';

export default function ProductCard({ group }) {
  const { toggleWishlist, isWishlisted } = useStorefront();
  const initialProduct = group.primary || group.variants[0];
  const [detailsOpen, setDetailsOpen] = useState(false);
  const [imageFailed, setImageFailed] = useState(false);
  const [imageLoaded, setImageLoaded] = useState(false);
  const imageRef = useRef(null);

  useEffect(() => {
    setImageFailed(false);
    const image = imageRef.current;
    if (image?.complete) {
      const loaded = image.naturalWidth > 0;
      setImageLoaded(loaded);
      setImageFailed(!loaded);
    } else {
      setImageLoaded(false);
    }
  }, [group.key, group.imageUrl]);

  if (!initialProduct) return null;

  const saved = group.variants.some((variant) => isWishlisted(variant.id));
  const priceRange = group.minPrice !== group.maxPrice
    ? `${money(group.minPrice)} – ${money(group.maxPrice)}`
    : money(group.minPrice);

  const toggleSaved = () => {
    group.variants.forEach((variant) => {
      const isSaved = isWishlisted(variant.id);
      if (saved === isSaved) toggleWishlist(variant.id);
    });
  };

  return (
    <>
      <article className="shop-product">
        <div className="shop-product-media">
          {group.imageUrl && !imageFailed ? (
            <img
              ref={imageRef}
              src={group.imageUrl}
              alt={group.name}
              loading="lazy"
              onLoad={() => setImageLoaded(true)}
              onError={() => setImageFailed(true)}
              style={{
                opacity: imageLoaded ? 1 : 0,
                objectPosition: `${group.primary?.imagePositions?.[0]?.x ?? 50}% ${group.primary?.imagePositions?.[0]?.y ?? 50}%`
              }}
            />
          ) : (
            <div className="shop-product-placeholder" aria-hidden="true">👟</div>
          )}
          {group.imageUrl && !imageLoaded && !imageFailed && <span className="shop-product-image-loading" aria-hidden="true" />}
          <button
            type="button"
            className="shop-media-open"
            onClick={() => setDetailsOpen(true)}
            aria-label={`View ${group.name} photos and options`}
          >
            <span>View details</span>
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
          {!group.anyAvailable && <span className="shop-badge shop-badge-top shop-badge-sold">Sold out</span>}
          {group.featured && <span className="shop-badge shop-badge-top-right shop-badge-featured">Featured</span>}
        </div>

        <div className="shop-product-body">
          {group.brand && <span className="shop-product-brand">{group.brand}</span>}
          <h3><a href={`/shop/product/${initialProduct.id}`}>{group.name}</a></h3>
          {group.colorways?.length > 1 && (
            <div className="shop-card-colorways" aria-label="Choose a colourway">
              {group.colorways.map((colorway) => {
                const target = colorway.primary || colorway.variants[0];
                const active = Boolean(target) && target.id === initialProduct.id;
                const out = !colorway.anyAvailable;
                return (
                  <a
                    key={colorway.key}
                    href={target ? `/shop/product/${target.id}` : '#'}
                    className={`shop-card-colorway${active ? ' active' : ''}${out ? ' out' : ''}`}
                    aria-label={out ? `${colorway.colorway}, sold out` : `View ${colorway.colorway}`}
                    title={colorway.colorway}
                  >
                    {colorway.imageUrl ? (
                      <img src={colorway.imageUrl} alt="" loading="lazy" />
                    ) : (
                      <span>{colorway.colorway.slice(0, 2).toUpperCase()}</span>
                    )}
                  </a>
                );
              })}
              <small>{group.colorways.length} colourways</small>
            </div>
          )}
          <div className="shop-product-foot">
            <strong>{priceRange}</strong>
            <button
              type="button"
              className="btn btn-primary shop-add"
              onClick={() => setDetailsOpen(true)}
              disabled={!group.anyAvailable}
            >
              {group.anyAvailable ? 'Choose options' : 'Sold out'}
            </button>
          </div>
        </div>
      </article>
      {detailsOpen && <ProductDetailDrawer product={initialProduct} onClose={() => setDetailsOpen(false)} />}
    </>
  );
}
