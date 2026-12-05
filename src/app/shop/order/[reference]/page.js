import OrderConfirmationView from '../../../../views/storefront/OrderConfirmationView';

export const metadata = { title: 'Order confirmation — Sneakwise' };

export default async function OrderConfirmationPage({ params }) {
  const { reference } = await params;
  return <OrderConfirmationView reference={decodeURIComponent(reference || '')} />;
}
