'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { useStorefront } from './StorefrontProvider';
import { groupProducts } from '../../viewmodels/storefront/groupProducts';

function NavIcon({ name }) {
  const common = { width: 16, height: 16, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: 1.8, strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': true };
  if (name === 'shop') {
    return (
      <svg {...common}>
        <path d="M3 9l1-5h16l1 5" />
        <path d="M3 9a2 2 0 1 0 4 0 2 2 0 1 0 4 0 2 2 0 1 0 4 0 2 2 0 1 0 4 0" />
        <path d="M5 11v9h14v-9" />
        <path d="M10 20v-5h4v5" />
      </svg>
    );
  }
  if (name === 'wishlist') {
    return (
      <svg {...common}>
        <path d="M12 21s-7-4.4-9.3-9A5.5 5.5 0 0 1 12 7.6 5.5 5.5 0 0 1 21.3 12c-2.3 4.6-9.3 9-9.3 9Z" />
      </svg>
    );
  }
  if (name === 'track') {
    return (
      <svg {...common}>
        <circle cx="11" cy="11" r="7" />
        <path d="M20 20l-3.5-3.5" />
        <path d="M11 8v3l2 2" />
      </svg>
    );
  }
  if (name === 'account') {
    return (
      <svg {...common}>
        <path d="M20 21a8 8 0 0 0-16 0" />
        <circle cx="12" cy="8" r="4" />
      </svg>
    );
  }
  return (
    <svg {...common}>
      <path d="M6 8V6a6 6 0 1 1 12 0v2" />
      <path d="M3 8h18l-1 13H4L3 8Z" />
    </svg>
  );
}

export default function StorefrontHeader() {
  const { catalog, wishlist, cartCount } = useStorefront();
  const [menuOpen, setMenuOpen] = useState(false);
  const menuToggleRef = useRef(null);
  const savedStyles = useMemo(
    () => groupProducts(catalog.products.filter((product) => wishlist.includes(product.id))).length,
    [catalog.products, wishlist]
  );

  useEffect(() => {
    if (!menuOpen) return undefined;
    const closeOnEscape = (event) => {
      if (event.key !== 'Escape') return;
      setMenuOpen(false);
      menuToggleRef.current?.focus();
    };
    document.addEventListener('keydown', closeOnEscape);
    return () => document.removeEventListener('keydown', closeOnEscape);
  }, [menuOpen]);

  return (
    <header className="shop-topbar">
      <a className="shop-brand" href="/shop" aria-label="Sneakwise home">
        <img
          src="/sneakwise-Logo-nobg.png"
          alt="Sneakwise"
          className="shop-brand-logo"
          width={150}
          height={44}
          decoding="async"
          fetchPriority="high"
        />
      </a>
      <button
        ref={menuToggleRef}
        className="shop-menu-toggle"
        type="button"
        aria-label={menuOpen ? 'Close menu' : 'Open menu'}
        aria-expanded={menuOpen}
        aria-controls="storefront-navigation"
        onClick={() => setMenuOpen((open) => !open)}
      >
        <span className={`shop-menu-icon${menuOpen ? ' is-open' : ''}`} aria-hidden="true">
          <span />
          <span />
          <span />
        </span>
      </button>
      <nav
        className={`shop-nav${menuOpen ? ' is-open' : ''}`}
        id="storefront-navigation"
        aria-label="Storefront"
        onClick={() => setMenuOpen(false)}
      >
        <a href="/shop"><NavIcon name="shop" /><span>Shop</span></a>
        <a href="/shop/track"><NavIcon name="track" /><span>Track order</span></a>
        <details className="shop-nav-more">
          <summary>More</summary>
          <div className="shop-nav-more-menu">
            <a href="/shop/wishlist"><NavIcon name="wishlist" /><span>Wishlist</span>{savedStyles > 0 ? <span className="shop-count">{savedStyles}</span> : null}</a>
            <a href="/shop/account"><NavIcon name="account" /><span>Account</span></a>
          </div>
        </details>
        <a href="/shop/cart" className="shop-nav-cart" aria-label={`Shopping bag, ${cartCount} item${cartCount === 1 ? '' : 's'}`}>
          <NavIcon name="bag" />
          <span>Bag</span>
          {cartCount > 0 ? <span className="shop-count">{cartCount}</span> : null}
        </a>
      </nav>
    </header>
  );
}
