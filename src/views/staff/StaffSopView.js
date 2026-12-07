'use client';

import { useEffect } from 'react';
import { useRouter } from 'next/navigation';
import { useSession } from '../../viewmodels/useSession';
import BrandLoader from '../components/BrandLoader';
import { Card, Shell } from '../components/ui';

const steps = [
  {
    title: 'Payment is already collected online',
    body: 'Customers pay through Paystack by card, mobile money or bank. Sneakwise never asks for card numbers or MoMo PINs in chat. That is a red flag.'
  },
  {
    title: 'Open Admin → Online orders',
    body: 'Each paid order shows its Paystack reference, receipt number and delivery choice. Use Details to see the phone, email, delivery address, note and line items. A fulfilled order has already reduced stock in the fulfilment branch.'
  },
  {
    title: 'Pick the exact pair',
    body: 'Match the SKU and EU size on the order. If the pair is not on the shelf, check another branch before changing anything.'
  },
  {
    title: 'Retry fulfilment, never the charge',
    body: 'If an order says Needs action, fix the stock and press Retry fulfilment. The customer has already paid; do not take a second payment.'
  },
  {
    title: 'Hand over or dispatch',
    body: 'Confirm the customer name, phone, delivery option and address. Pack the receipt, then send the customer their order reference or receipt. Customers can track the order at /shop/track with their reference and email.'
  }
];

export default function StaffSopView() {
  const router = useRouter();
  const { user, loading, signOut, sessionExpiring } = useSession();

  useEffect(() => {
    if (!loading && !user) router.replace('/staff');
  }, [loading, user, router]);

  if (loading) return <BrandLoader fullScreen label="Loading your workspace" />;
  if (!user) return null;

  return (
    <Shell
      user={user}
      onSignOut={signOut}
      sessionExpiring={sessionExpiring}
      links={[
        { href: '/staff/pos', label: 'POS' },
        ...(user.role === 'admin' ? [{ href: '/staff/admin', label: 'Admin' }] : []),
        { href: '/staff/sop', label: 'Order SOP' }
      ]}
    >
      <div className="page-head">
        <div>
          <p className="eyebrow">Staff guide</p>
          <h1>Online order SOP</h1>
          <p className="muted">Paystack takes payment. Staff pick, pack and hand over the pair.</p>
        </div>
      </div>

      <div className="stack">
        <Card title="Five-step fulfilment flow">
          <ol className="shop-sop">
            {steps.map((step) => (
              <li key={step.title}><strong>{step.title}.</strong> {step.body}</li>
            ))}
          </ol>
        </Card>

        <Card title="Safety rules" subtitle="Non-negotiable for every order.">
          <ul className="shop-sop-rules">
            <li>Never request a card number, CVV, MoMo PIN or one-time password.</li>
            <li>Never charge a customer again for an order Paystack already marked paid.</li>
            <li>Never mark an order fulfilled if the exact SKU and size are not packed.</li>
            <li>Never edit a paid order total by hand. Refunds go through Paystack.</li>
            <li>Never create a duplicate sale; paid orders already appear in Sales with a receipt.</li>
          </ul>
        </Card>

        <Card title="Quick links">
          <div className="row">
            <a className="btn btn-primary" href="/staff/pos">Open POS</a>
            {user.role === 'admin' && <a className="btn btn-secondary" href="/staff/admin?tab=Online%20orders">View online orders</a>}
            {user.role === 'admin' && <a className="btn btn-ghost" href="/staff/admin?tab=Insights">View storefront insights</a>}
            <a className="btn btn-ghost" href="/shop" target="_blank" rel="noopener noreferrer">Preview storefront ↗</a>
          </div>
        </Card>
      </div>
    </Shell>
  );
}
