import { StorefrontProvider } from '../../views/storefront/StorefrontProvider';
import StorefrontHeader from '../../views/storefront/StorefrontHeader';

export const metadata = {
  title: 'Sneakwise — Sneaker Boutique',
  description: 'Browse Sneakwise sneakers and slides, build a bag and pay securely online.'
};

export default function ShopLayout({ children }) {
  return (
    <StorefrontProvider>
      <div className="shop-shell">
        <StorefrontHeader />
        <main className="shop-main">{children}</main>
        <footer className="shop-footer">
          <span>SNEAKWISE</span>
          <span>Fresh pairs, paid securely with Paystack.</span>
        </footer>
      </div>
    </StorefrontProvider>
  );
}
