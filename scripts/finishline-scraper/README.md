# Finish Line Shoe Scraper

Scrapes shoe products from [finishline.com](https://www.finishline.com), downloads images, and exports an Excel workbook.

## What it collects (per shoe)

- Name, brand, style/SKU, color
- Sale price, original price, currency
- Available sizes
- Category / breadcrumb
- Product URL
- All product image URLs
- Downloaded image files (saved locally)
- Description, rating, review count
- Scrape timestamp/status

## Output

Written to `data/finishline-scrape/` by default:

- `finishline-shoes.xlsx` — Excel workbook (one row per product, with an embedded thumbnail preview)
- `finishline-shoes.json` — full structured data
- `images/<style>/img-01.jpg ...` — downloaded product images
- `progress.json` — resume checkpoint (safe to re-run)

## Run

```bash
# Default: men's/women's/boys'/girls' shoes, headless, resumes if interrupted
npm run scrape:finishline

# Visible browser (recommended if you hit bot protection)
node scripts/scrape-finishline.mjs --headed

# Limit to 25 products (good for a test run)
node scripts/scrape-finishline.mjs --headed --limit 25

# Scrape a specific category/listing URL
node scripts/scrape-finishline.mjs --url "https://www.finishline.com/plp/mens-shoes" --limit 100

# More pages / slower / custom output folder
node scripts/scrape-finishline.mjs --headed --max-pages 30 --delay 2000 --out ./data/finishline
```

## Useful flags

- `--url <url>` — listing/category URL (repeatable)
- `--limit <n>` — max products (0 = all found)
- `--max-pages <n>` — max listing pages per category (default 20)
- `--out <dir>` — output directory
- `--headed` — show the browser window
- `--slowmo <ms>` — slow browser actions
- `--delay <ms>` — delay between actions (default 1200)
- `--concurrency <n>` — parallel product pages (default 2)
- `--no-images` — skip image downloads (keeps image URLs)
- `--no-resume` — start fresh
- `--chrome <path>` — Chrome/Edge executable path

## Easy mode: browse normally, auto-save images (recommended if blocked)

If Finish Line blocks automated page loads, use your own browser session instead of right-clicking every image:

1. Install **Tampermonkey** in Chrome/Edge.
2. Import `scripts/finishline-scraper/finishline-export.user.js` (Tampermonkey → Utilities → Import).
3. Browse `https://www.finishline.com/plp/mens-shoes` (and other categories) normally.
4. Each shoe card now has a yellow **↓ Save shoe** button — **one click** grabs that shoe's name, brand, price, SKU and other details, and bulk-downloads its images with clean `SKU-name-01.jpg` filenames. Allow multiple downloads when Chrome asks.
5. The **Sneakwise export** panel (bottom-right) also has:
   - **Collect + download page** — one click for every shoe currently on the page + all their images
   - **Scroll / load more**, **Collect details only**, **Download all saved images**
   - **Export data (.json)** — full details for the Excel importer
   - **Download CSV** — instant spreadsheet with names, prices, URLs and image filenames
5. Turn the exported JSON into the Excel workbook (downloads any missing images too):
   ```bash
   node scripts/import-finishline-data.mjs "C:\Users\DELL\Downloads\finishline-export-2026-12-22.json"
   ```
   Repeat after browsing more categories — pass multiple JSON files at once if you like.

This runs only on finishline.com in your own browser, does not bypass challenges or rotate IPs, and just automates the repetitive saving part.

## Notes on bot protection

Finish Line uses Akamai bot protection. The scraper uses your installed Chrome (real browser) with stealth settings and pacing, but you may still see an access-denied/challenge page.

If that happens:
1. Run with `--headed`.
2. If a challenge appears, solve it in the opened browser window.
3. The scraper will continue; progress is saved to `progress.json` so you can rerun safely.

## Excel images

Excel can embed images, but they are anchored to cells (not stored as cell text values). The workbook includes:
- a **Thumbnail** column with an embedded preview (JPEG/PNG/GIF)
- **Image URLs** and **Local Image Files** columns for the full-size downloads

WebP/AVIF images are downloaded but may not be embedded as thumbnails by ExcelJS; the file paths are still in the sheet.
