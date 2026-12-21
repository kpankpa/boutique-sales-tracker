import ProductDetailView from '../../../../views/storefront/ProductDetailView';
import { getShopProduct } from '../../../../models/services/storeService';
import { notFound } from 'next/navigation';

export const metadata = { title: 'Product details | Sneakwise' };

export default async function ProductPage({ params }) {
  const { id } = await params;
  const detail = await getShopProduct(id);
  if (!detail) notFound();
  return <ProductDetailView key={id} productId={id} initialDetail={detail} />;
}
