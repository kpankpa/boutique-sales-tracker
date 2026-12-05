// Barcode rules shared by the till, Admin and printed labels.
//
// Product labels use the manufacturer's own GTIN (EAN-13, UPC-A or EAN-8) when
// the value is complete and its check digit is valid. Anything else, including
// SKU fallback labels, uses Code 128. We never invent a GTIN: a made-up number
// could collide with a real product from another brand.

export const BARCODE_FORMATS = Object.freeze({
  EAN13: 'EAN13',
  EAN8: 'EAN8',
  UPCA: 'UPC',
  CODE128: 'CODE128'
});

const CODE128_SAFE = /^[\x20-\x7E]+$/;

// GS1 check digit: the rightmost data digit has weight 3, then 1, 3, ...
export function gtinCheckDigit(dataDigits) {
  const digits = String(dataDigits ?? '');
  if (!/^\d+$/.test(digits)) return null;
  let sum = 0;
  for (let index = 0; index < digits.length; index += 1) {
    const digit = Number(digits[digits.length - 1 - index]);
    sum += digit * (index % 2 === 0 ? 3 : 1);
  }
  return (10 - (sum % 10)) % 10;
}

export function hasValidGtinCheckDigit(value) {
  const digits = String(value ?? '');
  if (!/^\d+$/.test(digits) || digits.length < 2) return false;
  return gtinCheckDigit(digits.slice(0, -1)) === Number(digits[digits.length - 1]);
}

// Picks a printable symbology without changing the encoded value. 13-digit
// values stay EAN-13, 12-digit values stay UPC-A, 8-digit values stay EAN-8 and
// everything else becomes Code 128. Invalid check digits fall back to Code 128
// so the printed barcode still scans back to the exact stored value.
export function resolveBarcodeSymbology(rawValue) {
  const value = String(rawValue ?? '').trim();
  if (!value) return null;

  if (/^\d{13}$/.test(value) && hasValidGtinCheckDigit(value)) {
    return { value, format: BARCODE_FORMATS.EAN13, kind: 'gtin' };
  }
  if (/^\d{12}$/.test(value) && hasValidGtinCheckDigit(value)) {
    return { value, format: BARCODE_FORMATS.UPCA, kind: 'gtin' };
  }
  if (/^\d{8}$/.test(value) && hasValidGtinCheckDigit(value)) {
    return { value, format: BARCODE_FORMATS.EAN8, kind: 'gtin' };
  }
  if (CODE128_SAFE.test(value)) {
    return { value, format: BARCODE_FORMATS.CODE128, kind: 'code128' };
  }
  return null;
}

// Manufacturer barcode first, then the item code. The source tells staff which
// one they are looking at on the printed label.
export function productLabelBarcode(product) {
  const manufacturer = String(product?.barcode ?? '').trim();
  if (manufacturer) {
    const resolved = resolveBarcodeSymbology(manufacturer);
    if (resolved) return { ...resolved, source: 'manufacturer' };
  }

  const sku = String(product?.sku ?? '').trim();
  if (sku) {
    const resolved = resolveBarcodeSymbology(sku);
    if (resolved) return { ...resolved, source: 'sku' };
  }

  return null;
}

// Receipts use Code 128 because receipt numbers mix letters and digits.
export function receiptBarcode(receiptNo) {
  const value = String(receiptNo ?? '').trim();
  if (!value || !CODE128_SAFE.test(value)) return null;
  return { value, format: BARCODE_FORMATS.CODE128, kind: 'code128' };
}

// A UPC-A scanned by many wedges arrives as a 13-digit EAN-13 with a leading
// zero. Treat those as the same product so the same box always resolves.
export function barcodeMatchValues(rawCode) {
  const value = String(rawCode ?? '').trim().toUpperCase();
  if (!value) return [];

  const values = [value];
  if (/^\d{13}$/.test(value) && value.startsWith('0')) values.push(value.slice(1));
  if (/^\d{12}$/.test(value)) values.push(`0${value}`);
  if (/^\d{14}$/.test(value) && value.startsWith('00')) values.push(value.slice(2));
  return [...new Set(values)];
}
