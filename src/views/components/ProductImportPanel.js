'use client';

import { useState } from 'react';
import { Button, Card } from './ui';

const cellText = (value) => {
  if (value == null) return '';
  if (typeof value === 'object') return String(value.text ?? value.result ?? '');
  return String(value).trim();
};

function toDataUrl(media) {
  if (!media?.buffer || !['jpeg', 'png'].includes(media.extension)) return '';
  const bytes = new Uint8Array(media.buffer);
  let binary = '';
  for (let start = 0; start < bytes.length; start += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(start, start + 0x8000));
  }
  const mime = media.extension === 'jpeg' ? 'jpeg' : 'png';
  return `data:image/${mime};base64,${window.btoa(binary)}`;
}

function parseWorkbook(workbook, sheet) {
  const header = new Map();
  sheet.getRow(1).eachCell((cell, index) => header.set(cellText(cell.value).toLowerCase(), index));
  const column = (...names) => names.map((name) => header.get(name.toLowerCase())).find(Boolean);
  const cols = {
    style: column('Style Code', 'Style/SKU', 'Style / SKU'),
    name: column('Product Name', 'Product', 'Name'),
    brand: column('Brand'),
    category: column('Category'),
    colorway: column('Colorway', 'Color'),
    sizes: column('Sizes (comma-separated)', 'Sizes'),
    price: column('Selling Price (GHS)', 'Price (GHS)', 'Sale (GHS)'),
    cost: column('Cost (GHS)'),
    imageUrl: column('Image URL (optional)', 'Image URL')
  };
  const missing = ['style', 'name', 'brand', 'category', 'colorway', 'sizes', 'price'].filter((key) => !cols[key]);
  if (missing.length) throw new Error(`Import sheet is missing these columns: ${missing.join(', ')}.`);

  const rowImages = new Map();
  for (const image of sheet.getImages()) {
    const media = workbook.getImage(Number(image.imageId));
    const rowNumber = Math.floor(image.range.tl.row) + 1;
    const dataUrl = toDataUrl(media);
    if (dataUrl) rowImages.set(rowNumber, dataUrl);
  }

  const groups = new Map();
  const errors = [];
  for (let rowNumber = 2; rowNumber <= sheet.rowCount; rowNumber += 1) {
    const row = sheet.getRow(rowNumber);
    const raw = (key) => cols[key] ? cellText(row.getCell(cols[key]).value) : '';
    const styleCode = raw('style');
    const name = raw('name');
    if (!styleCode && !name) continue;
    const price = Number(raw('price'));
    const category = raw('category').toLowerCase();
    if (!styleCode || !name || !Number.isFinite(price) || price <= 0 || !['shoes', 'slides'].includes(category)) {
      errors.push(`Row ${rowNumber}: check style code, product name, category (shoes/slides), and a positive GHS price.`);
      continue;
    }
    const key = styleCode.toUpperCase();
    const sizes = raw('sizes').split(/[,;|]/).map((size) => size.trim()).filter(Boolean);
    const imageUrl = rowImages.get(rowNumber) || raw('imageUrl');
    const colorway = raw('colorway') || 'Standard';
    const current = groups.get(key);
    if (current && (current.name.toLowerCase() !== name.toLowerCase() || current.category !== category || current.price !== price)) {
      errors.push(`Row ${rowNumber}: style ${styleCode} has a different product name, category, or price from its other colorway rows.`);
      continue;
    }
    const product = current || { baseSku: styleCode, name, brand: raw('brand'), category, price, cost: Number(raw('cost')) || 0, colorways: [] };
    let color = product.colorways.find((entry) => entry.colorway.toLowerCase() === colorway.toLowerCase());
    if (!color) {
      color = { colorway, sizes: [], imageUrls: [], openingStockBySize: {} };
      product.colorways.push(color);
    }
    color.sizes = [...new Set([...color.sizes, ...sizes])];
    if (imageUrl && !color.imageUrls.includes(imageUrl)) color.imageUrls.push(imageUrl);
    groups.set(key, product);
  }
  return { products: [...groups.values()], errors };
}

export function ProductImportPanel({ onImport }) {
  const [fileName, setFileName] = useState('');
  const [products, setProducts] = useState([]);
  const [errors, setErrors] = useState([]);
  const [status, setStatus] = useState('');
  const [working, setWorking] = useState(false);

  const readFile = async (file) => {
    setStatus(''); setErrors([]); setProducts([]); setFileName(file?.name || '');
    if (!file) return;
    setWorking(true);
    try {
      const ExcelJS = (await import('exceljs')).default;
      const workbook = new ExcelJS.Workbook();
      await workbook.xlsx.load(await file.arrayBuffer());
      const sheet = workbook.getWorksheet('Import');
      if (!sheet) throw new Error('This workbook needs an “Import” sheet. Download or regenerate the Finish Line workbook first.');
      const parsed = parseWorkbook(workbook, sheet);
      setProducts(parsed.products); setErrors(parsed.errors);
      setStatus(parsed.products.length ? `${parsed.products.length} product styles are ready. Each style will be added with zero stock.` : 'No products were ready to import.');
    } catch (failure) {
      setStatus(failure.message || 'Could not read this Excel file.');
    } finally { setWorking(false); }
  };

  const runImport = async () => {
    setWorking(true); setStatus('Importing products and images…');
    try {
      const result = await onImport(products);
      if (result) {
        const succeeded = result.imported ?? 0;
        setStatus(`Finished: ${succeeded} style${succeeded === 1 ? '' : 's'} imported. ${result.failed || 0} need attention.`);
        const failures = (result.results || []).filter((row) => !row.ok).map((row) => `${row.styleCode}: ${row.error}`);
        setErrors((current) => [...current, ...failures]);
        setProducts([]);
      }
    } catch (failure) { setStatus(failure.message || 'Import stopped.'); }
    finally { setWorking(false); }
  };

  return <Card title="Import products from Excel" subtitle="One row per colourway. Share a Style Code across its color rows; the importer groups them into one style and creates its size variants. Opening stock is always zero.">
    <div className="stack">
      <label className="field">
        <span className="field-label">Excel workbook (.xlsx)</span>
        <input type="file" accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" disabled={working} onChange={(event) => readFile(event.target.files?.[0])} />
        <span className="field-hint">The Import sheet uses embedded images from the workbook. Finish Line did not provide sizes, so fill the Sizes column for real size variants. Blank sizes import as a no-size catalog entry. Review Selling Price (GHS) before importing.</span>
      </label>
      {fileName && <small>{fileName}</small>}
      {status && <div className="scan-fill-status" role="status">{status}</div>}
      {errors.length > 0 && <div className="alert alert-error" role="alert">{errors.slice(0, 12).map((error) => <div key={error}>{error}</div>)}{errors.length > 12 && <div>…and {errors.length - 12} more rows need attention.</div>}</div>}
      {products.length > 0 && <div className="row"><Button type="button" disabled={working} onClick={runImport}>{working ? 'Importing…' : `Import ${products.length} styles (zero stock)`}</Button><small>{products.reduce((sum, product) => sum + product.colorways.reduce((n, color) => n + (color.sizes.length || 1), 0), 0)} size rows will be created.</small></div>}
    </div>
  </Card>;
}
