'use client';

import { useEffect, useRef, useState } from 'react';
import { resolveBarcodeSymbology } from '../../models/barcode';

// Renders a real, scannable barcode as SVG. JsBarcode is loaded on demand so it
// stays out of the main bundle until a label or receipt is actually printed.
export function Barcode({
  value,
  format,
  height = 56,
  width = 2,
  displayValue = true,
  className = '',
  alt
}) {
  const svgRef = useRef(null);
  const [failed, setFailed] = useState(false);
  const resolved = format
    ? { value: String(value ?? '').trim(), format }
    : resolveBarcodeSymbology(value);
  const resolvedValue = resolved?.value || '';
  const resolvedFormat = resolved?.format || '';

  useEffect(() => {
    let active = true;
    const node = svgRef.current;
    if (!node || !resolvedValue || !resolvedFormat) return undefined;

    setFailed(false);
    import('jsbarcode')
      .then((module) => {
        if (!active) return;
        const JsBarcode = module.default || module;
        JsBarcode(node, resolvedValue, {
          format: resolvedFormat,
          width,
          height,
          displayValue,
          fontSize: 13,
          textMargin: 2,
          margin: 4,
          background: '#ffffff',
          lineColor: '#111111'
        });
      })
      .catch(() => {
        if (active) setFailed(true);
      });

    return () => {
      active = false;
    };
  }, [resolvedValue, resolvedFormat, height, width, displayValue]);

  if (!resolvedValue) return <span className="barcode-missing">No barcode</span>;
  if (failed) return <span className="barcode-error">{resolvedValue}</span>;

  return (
    <svg
      ref={svgRef}
      className={`barcode-svg ${className}`.trim()}
      role="img"
      aria-label={alt || `Barcode ${resolvedValue}`}
    />
  );
}
