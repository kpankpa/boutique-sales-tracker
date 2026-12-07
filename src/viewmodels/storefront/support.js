// WhatsApp is a support channel only. Orders are paid online through Paystack;
// these helpers just open a friendly chat about a pair, size or delivery.
const MAX_TEXT = 280;

export function buildWhatsappUrl(number, message = '') {
  const digits = String(number || '').replace(/\D/g, '');
  if (!digits) return null;
  const text = String(message || '').replace(/\s+/g, ' ').trim().slice(0, MAX_TEXT);
  return `https://wa.me/${digits}${text ? `?text=${encodeURIComponent(text)}` : ''}`;
}

export function productSupportMessage(product, companyName = 'Sneakwise') {
  const name = String(product?.name || 'this product').trim();
  const size = product?.size ? `${product.sizeLabel || 'Size'} ${product.size}` : '';
  const parts = [`Hi ${companyName}, I have a question about ${name}`];
  if (size) parts.push(`(${size})`);
  parts.push(`(SKU: ${product?.sku || 'N/A'}).`);
  return parts.join(' ');
}

export function generalSupportMessage(companyName = 'Sneakwise') {
  return `Hi ${companyName}, I need help with an online order.`;
}
