'use client';

import { useEffect, useState } from 'react';
import { useStorefront } from './StorefrontProvider';
import ProductDetailDrawer from './ProductDetailDrawer';
import { money } from '../../viewmodels/storefront/cartMath';
import { buildWhatsappUrl, productSupportMessage } from '../../viewmodels/storefront/support';
import { trackShopEvent } from '../../viewmodels/storefront/analytics';

export default function ProductCard({ product }) {
  const { catalog, addToCart, toggleWishlist, isWishlisted } = useStorefront();
  const [added, setAdded] = useState(false);
  const [imageFailed, setImageFailed] = useState(false);
  const [detailsOpen, setDetailsOpen] = useState(false);
  const saved = isWishlisted(product.id);

  useEffect(() => {
    if (!added) return undefined;
    const timer = window.setTimeout(() => setAdded(false), 1600);
    return () => window.clearTimeout(timer);
  }, [added]);

  const supportUrl = buildWhatsappUrl(
    catalog.whatsappNumber,
    productSupportMessage(product, catalog.companyName)
  );

  const openSupport = () => {
    trackShopEvent('support_click', {
      productId: product.id,
      category: product.category,
      meta: { sku: product.sku, size: product.size || 'one-size', source: 'card' }
    });
  };

  const stockLabel = !product.available
    ? 'Sold out'
    : product.units <= 3
      ? `Only ${product.units} left`
      : 'Available';

  return (
    <>
      <article className="shop-product">
        <div className="shop-product-media">
          {product.imageUrl && !imageFailed ? (
            <img src={product.imageUrl} alt={product.name} onError={() => setImageFailed(true)} />
          ) : (
            <div className="shop-product-placeholder" aria-hidden="true">👟</div>
          )}
          <button
            type="button"
            className="shop-media-open"
            onClick={() => setDetailsOpen(true)}
            aria-label={`View ${product.name} details and size guide`}
          >
            <span>Quick view</span>
          </button>
          <button
            type="button"
            className={`shop-heart${saved ? ' active' : ''}`}
            onClick={() => toggleWishlist(product.id)}
            aria-label={saved ? `Remove ${product.name} from wishlist` : `Save ${product.name} to wishlist`}
            aria-pressed={saved}
          >
            {saved ? '♥' : '♡'}
          </button>
          <span className={`shop-stock${product.available ? '' : ' out'}`}>{stockLabel}</span>
        </div>
        <div className="shop-product-body">
          <span className="shop-category">{product.categoryLabel}</span>
          <h3><a href={`/shop/product/${product.id}`}>{product.name}</a></h3>
          <p className="shop-size">{product.size ? `${product.sizeLabel}: ${product.size}` : 'One size'}</p>
          <div className="shop-product-foot">
            <strong>{money(product.price)}</strong>
            <span className="shop-product-code">{product.sku}</span>
          </div>
          <div className="shop-product-actions">
            <button
              type="button"
              className="btn btn-primary shop-add"
              onClick={() => setAdded(addToCart(product))}
              disabled={!product.available}
            >
              {!product.available ? 'Sold out' : added ? 'Added ✓' : 'Add to bag'}
            </button>
            {supportUrl && (
              <a
                className="btn shop-wa"
                href={supportUrl}
                target="_blank"
                rel="noopener noreferrer"
                aria-label={`Ask about ${product.name}`}
                onClick={openSupport}
              >
                Ask a question
              </a>
            )}
          </div>
        </div>
      </article>
      {detailsOpen && <ProductDetailDrawer product={product} onClose={() => setDetailsOpen(false)} />}
    </>
  );
}
