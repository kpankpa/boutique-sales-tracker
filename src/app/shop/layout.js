import { connection } from 'next/server';
import { StorefrontProvider } from '../../views/storefront/StorefrontProvider';
import StorefrontHeader from '../../views/storefront/StorefrontHeader';
import { ensureSchema } from '../../models/database';
import { getShopCatalog } from '../../models/services/storeService';

export const metadata = {
  title: 'Sneakwise | Sneaker Boutique',
  description: 'Shop authentic sneakers and slides from Sneakwise. Choose your size and pay securely online.'
};

export default async function ShopLayout({ children }) {
  await connection();
  await ensureSchema();
  const catalog = await getShopCatalog();

  return (
    <StorefrontProvider initialCatalog={catalog}>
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
