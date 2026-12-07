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
          <span>SNEAKWISE</span>
          <span>Authentic sneakers and slides. Secure checkout powered by Paystack.</span>
        </footer>
      </div>
    </StorefrontProvider>
  );
}
