#!/usr/bin/env node
/**
 * Importer for data exported by scripts/finishline-scraper/finishline-export.user.js
 *
 * Reads one or more exported JSON files, optionally downloads missing images,
 * and writes:
 *   - finishline-shoes.xlsx (with embedded thumbnails)
 *   - finishline-shoes.json
 *
 * Usage:
 *   node scripts/import-finishline-data.mjs "C:\Users\DELL\Downloads\finishline-export-2026-12-22.json"
 *   node scripts/import-finishline-data.mjs --out ./data/finishline-scrape <file1.json> <file2.json>
 */

import fs from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";

const args = process.argv.slice(2);
let outDir = path.resolve("data", "finishline-scrape");
const files = [];
let downloadMissing = true;

for (let i = 0; i < args.length; i++) {
  if (args[i] === "--out") outDir = path.resolve(args[++i] || outDir);
  else if (args[i] === "--no-images") downloadMissing = false;
  else files.push(args[i]);
}

if (files.length === 0) {
  console.error("Usage: node scripts/import-finishline-data.mjs [--out <dir>] [--no-images] <export.json> [...]");
  process.exit(1);
}

const imagesDir = path.join(outDir, "images");
fs.mkdirSync(imagesDir, { recursive: true });

const slug = (s) => String(s || "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 60) || "shoe";
const hash = (s) => createHash("sha1").update(String(s)).digest("hex").slice(0, 8);
const clean = (s) => String(s || "").replace(/\s+/g, " ").trim();

const products = new Map();
for (const f of files) {
  const data = JSON.parse(fs.readFileSync(f, "utf8"));
  const list = Array.isArray(data) ? data : (data.products || []);
  for (const p of list) {
    if (!p || !p.url) continue;
    const prev = products.get(p.url) || {};
    products.set(p.url, {
      ...prev,
      ...p,
      images: [...new Set([...(prev.images || []), ...(p.images || [])].filter(Boolean))],
      localImages: [...new Set([...(prev.localImages || []), ...(p.localImages || [])])],
      sizes: [...new Set([...(prev.sizes || []), ...(p.sizes || [])].filter(Boolean))],
      status: "done",
    });
  }
  console.log(`Loaded ${list.length} products from ${f}`);
}

const list = [...products.values()].sort((a, b) =>
  clean(a.brand).localeCompare(clean(b.brand)) || clean(a.name).localeCompare(clean(b.name))
);
console.log(`Total unique products: ${list.length}`);

async function downloadImage(url, destBase) {
  const res = await fetch(url, {
    headers: {
      "user-agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
      "accept": "image/avif,image/webp,image/apng,image/*,*/*;q=0.8",
      "referer": "https://www.finishline.com/",
    },
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const ct = (res.headers.get("content-type") || "").toLowerCase();
  let ext = ".jpg";
  if (ct.includes("png")) ext = ".png";
  else if (ct.includes("webp")) ext = ".webp";
  else if (ct.includes("gif")) ext = ".gif";
  else if (ct.includes("avif")) ext = ".avif";
  const buf = Buffer.from(await res.arrayBuffer());
  if (buf.length < 500) throw new Error("Too small");
  const file = destBase + ext;
  fs.writeFileSync(file, buf);
  return file;
}

if (downloadMissing) {
  let count = 0;
  for (const p of list) {
    p.localImages = p.localImages || [];
    const folder = path.join(imagesDir, `${slug(p.sku || p.name)}-${hash(p.url || p.name)}`);
    for (let i = 0; i < (p.images || []).length; i++) {
      const url = p.images[i];
      if (p.localImages.some(x => x.sourceUrl === url && x.file && fs.existsSync(x.file))) continue;
      fs.mkdirSync(folder, { recursive: true });
      try {
        const file = await downloadImage(url, path.join(folder, `img-${String(i + 1).padStart(2, "0")}`));
        p.localImages.push({ sourceUrl: url, file });
        count++;
      } catch (e) {
        p.localImages.push({ sourceUrl: url, file: "", error: e.message });
      }
      await new Promise(r => setTimeout(r, 120));
    }
  }
  console.log(`Downloaded ${count} missing image(s).`);
}

const jsonFile = path.join(outDir, "finishline-shoes.json");
fs.writeFileSync(jsonFile, JSON.stringify({ exportedAt: new Date().toISOString(), count: list.length, products: list }, null, 2));

let ExcelJS;
try { ExcelJS = (await import("exceljs")).default; }
catch { console.error("exceljs missing; run npm install. JSON written to", jsonFile); process.exit(0); }

const wb = new ExcelJS.Workbook();
const ws = wb.addWorksheet("Shoes", { views: [{ state: "frozen", ySplit: 1 }] });
ws.columns = [
  { header: "#", key: "idx", width: 5 },
  { header: "Thumbnail", key: "thumb", width: 18 },
  { header: "Name", key: "name", width: 42 },
  { header: "Brand", key: "brand", width: 18 },
  { header: "Style/SKU", key: "sku", width: 20 },
  { header: "Color", key: "color", width: 22 },
  { header: "Sale Price", key: "salePrice", width: 12 },
  { header: "Original Price", key: "price", width: 14 },
  { header: "Currency", key: "currency", width: 9 },
  { header: "Sizes", key: "sizes", width: 24 },
  { header: "Category", key: "category", width: 32 },
  { header: "Product URL", key: "url", width: 50 },
  { header: "Image URLs", key: "imageUrls", width: 60 },
  { header: "Local Image Files", key: "localImages", width: 60 },
  { header: "Description", key: "description", width: 55 },
  { header: "Scraped At", key: "scrapedAt", width: 22 },
];

const header = ws.getRow(1);
header.height = 22;
header.font = { bold: true, color: { argb: "FFFFFFFF" } };
header.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FF111111" } };

for (let i = 0; i < list.length; i++) {
  const p = list[i];
  const localFiles = (p.localImages || []).map(x => x.file).filter(Boolean);
  const rowIndex = i + 2;
  const row = ws.addRow({
    idx: i + 1,
    name: clean(p.name),
    brand: clean(p.brand),
    sku: clean(p.sku),
    color: clean(p.color),
    salePrice: p.salePrice || "",
    price: p.price || "",
    currency: p.currency || "USD",
    sizes: (p.sizes || []).join(", "),
    category: clean(p.category),
    url: p.url || "",
    imageUrls: (p.images || []).join(" | "),
    localImages: localFiles.join(" | "),
    description: clean(p.description),
    scrapedAt: p.scrapedAt || "",
  });
  row.height = 70;
  row.alignment = { vertical: "top", wrapText: true };
  if (p.url) {
    const c = row.getCell("url");
    c.value = { text: p.url, hyperlink: p.url };
    c.font = { color: { argb: "FF0563C1" }, underline: true };
  }
  const first = localFiles.find(f => /\.(jpe?g|png|gif)$/i.test(f) && fs.existsSync(f));
  if (first) {
    try {
      const ext = path.extname(first).toLowerCase() === ".png" ? "png" : "jpeg";
      const id = wb.addImage({ filename: first, extension: ext });
      ws.addImage(id, { tl: { col: 1.05, row: rowIndex - 1 + 0.05 }, ext: { width: 90, height: 90 }, editAs: "oneCell" });
    } catch {}
  }
}

ws.autoFilter = { from: "A1", to: "P1" };
const xlsxFile = path.join(outDir, "finishline-shoes.xlsx");
await wb.xlsx.writeFile(xlsxFile);
console.log(`Excel written: ${xlsxFile} (${list.length} rows)`);
console.log(`JSON written:  ${jsonFile}`);
