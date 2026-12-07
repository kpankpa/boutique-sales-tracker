'use client';

import { useStorefront } from './StorefrontProvider';
import { buildWhatsappUrl, generalSupportMessage } from '../../viewmodels/storefront/support';
import { deliveryFeeLabel, deliveryIsQuote } from '../../viewmodels/storefront/cartMath';
import { formatDeliveryLabel } from '../format';

export default function TermsView() {
  const { catalog } = useStorefront();
  const supportUrl = buildWhatsappUrl(
    catalog.whatsappNumber,
    generalSupportMessage(catalog.companyName || 'Sneakwise')
  );
  const deliveryOptions = Array.isArray(catalog.deliveryOptions) ? catalog.deliveryOptions : [];

  return (
    <div className="shop-page">
      <section className="shop-panel terms-panel">
        <span className="shop-eyebrow">Store policy</span>
        <h1>Terms and Conditions</h1>
        <p className="muted">
          These terms apply to purchases made through the Sneakwise online store. By placing an order, you agree to the terms below.
        </p>
        <p className="terms-updated">Last updated: 7 December 2026</p>

        <div className="terms-sections">
          <section className="terms-section">
            <h2>1. Products and availability</h2>
            <p>We aim to display accurate product names, prices, sizes, and photos. Colours may look slightly different depending on your device screen.</p>
            <p>All orders are subject to availability. If an item becomes unavailable after you place an order, we will contact you to arrange a refund or a suitable replacement.</p>
          </section>

          <section className="terms-section">
            <h2>2. Prices and payment</h2>
            <p>Prices are shown in Ghana Cedis (GHS). The total shown at checkout is the amount due for the items in your bag and any delivery fee that is fixed at checkout.</p>
            <p>Online payments are processed securely through Paystack. Sneakwise does not collect or store your card, mobile money PIN, or bank login details.</p>
            <p>An order is confirmed only after payment has been successfully received and confirmed.</p>
          </section>

          <section className="terms-section">
            <h2>3. Delivery and pickup</h2>
            <p>Available delivery options are shown at checkout. The delivery option you select determines how delivery fees are handled.</p>
            <ul className="terms-list">
              {deliveryOptions.length > 0 ? deliveryOptions.map((option) => (
                <li key={option.label}>
                  <strong>{formatDeliveryLabel(option.label)}:</strong>{' '}
                  {deliveryIsQuote(option)
                    ? 'Delivery fee will be communicated after order confirmation and before dispatch.'
                    : `${deliveryFeeLabel(option)}${Number(option.fee) > 0 ? ' flat delivery fee.' : '.'}`}
                </li>
              )) : (
                <>
                  <li><strong>Pickup at Sneakwise:</strong> Free.</li>
                  <li><strong>Delivery in Accra:</strong> Delivery fee may be a flat rate or confirmed after order review, depending on the option shown at checkout.</li>
                  <li><strong>Delivery outside Accra:</strong> Delivery fee will be communicated after order confirmation and before dispatch.</li>
                </>
              )}
            </ul>
            <p>For delivery options marked as “To be confirmed”, we will contact you after your order is confirmed to agree on the delivery fee and delivery details before dispatch. If you do not agree to the confirmed delivery arrangement, we will offer a pickup option or a refund of the item amount paid, where applicable.</p>
            <p>Please provide a correct phone number and, for courier deliveries, a complete delivery address. Delivery times may vary based on your location, rider availability, and order confirmation time.</p>
          </section>

          <section className="terms-section">
            <h2>4. Order confirmation and tracking</h2>
            <p>After a successful payment, you will see an order confirmation page with your order reference. Keep this reference for support and tracking.</p>
            <p>You can check your order status on the Track Order page using your order reference and the email address used at checkout.</p>
          </section>

          <section className="terms-section">
            <h2>5. Returns, exchanges, and refunds</h2>
            <p>Please check your item as soon as you receive it. If there is a problem, contact us promptly with your order reference.</p>
            <p>We will review and resolve issues fairly in these cases:</p>
            <ul className="terms-list">
              <li><strong>Wrong item delivered:</strong> We will arrange an exchange or refund.</li>
              <li><strong>Item damaged before delivery or pickup:</strong> We will arrange an exchange or refund after review.</li>
              <li><strong>Item unavailable after payment:</strong> We will contact you to offer a replacement or a refund.</li>
            </ul>
            <p>For size or change-of-mind requests, we may offer an exchange if the item is unused, in its original condition, and the requested size is available. Delivery fees already spent on completed deliveries may not be refundable.</p>
          </section>

          <section className="terms-section">
            <h2>6. Cancellations</h2>
            <p>If you need to cancel an order, contact us as soon as possible. Orders that have already been dispatched or prepared for final delivery may not be eligible for cancellation.</p>
          </section>

          <section className="terms-section">
            <h2>7. Customer information</h2>
            <p>You are responsible for providing accurate contact and delivery details. We use your information to process orders, confirm delivery, send receipts, and provide support.</p>
            <p>We do not sell your personal information. Payment details are handled by Paystack under their security and compliance controls.</p>
          </section>

          <section className="terms-section">
            <h2>8. Contact</h2>
            <p>For order help, delivery confirmation, or product questions, contact Sneakwise.</p>
            {catalog.whatsappNumber ? (
              <p>
                WhatsApp: <a href={supportUrl || '#'} target="_blank" rel="noopener noreferrer">{catalog.whatsappNumber}</a>
              </p>
            ) : (
              <p>Use the contact details provided on the Sneakwise store page.</p>
            )}
          </section>
        </div>

        <div className="shop-checkout-actions">
          <a className="btn btn-primary" href="/shop">Continue shopping</a>
          <a className="btn btn-secondary" href="/shop/track">Track an order</a>
        </div>
      </section>
    </div>
  );
}
