import { StorefrontProvider } from '../../views/storefront/StorefrontProvider';
import StorefrontHeader from '../../views/storefront/StorefrontHeader';

export const metadata = {
  title: 'Sneakwise | Sneaker Boutique',
  description: 'Shop authentic sneakers and slides from Sneakwise. Choose your size and pay securely online.'
};

export default function ShopLayout({ children }) {
  return (
    <StorefrontProvider>
      <div className="shop-shell">
        <StorefrontHeader />
        <main className="shop-main">{children}</main>
        <footer className="shop-footer">
          <div className="shop-footer-brand">
            <span>SNEAKWISE</span>
            <span>Authentic sneakers and slides. Shop online with confidence.</span>
          </div>
          <nav className="shop-footer-links" aria-label="Store information">
            <a href="/shop/track">Track order</a>
            <a href="/shop/terms">Terms and conditions</a>
          </nav>
        </footer>
      </div>
    </StorefrontProvider>
  );
}
