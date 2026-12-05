export function money(value) {
  return `GH₵ ${Number(value || 0).toFixed(2)}`;
}

export function cartSubtotal(items) {
  return items.reduce(
    (total, item) => total + (Number(item.price) || 0) * (Number(item.qty) || 0),
    0
  );
}

export function deliveryFeeOf(option) {
  return Math.max(0, Number(option?.fee) || 0);
}

// Pickup/collection choices do not need a street address; courier choices do.
// Keep this in sync with the server-side check in onlineOrderService.
export function deliveryNeedsAddress(option) {
  return !/pick\s*up|pickup|collect|in[- ]?store|boutique/i.test(String(option?.label || ''));
}

export function orderTotal(items, option) {
  return Number((cartSubtotal(items) + deliveryFeeOf(option)).toFixed(2));
}
