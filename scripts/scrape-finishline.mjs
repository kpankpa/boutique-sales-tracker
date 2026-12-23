#!/usr/bin/env node
/**
 * Finish Line shoe scraper
 *
 * What it does:
 * - Opens finishline.com in a real browser (Playwright + your installed Chrome)
 * - Collects shoe product links from one or more category/listing URLs
 * - Visits each product page and extracts details (name, brand, price, sizes, colors, images, etc.)
 * - Downloads product images to a local folder
 * - Exports everything to an Excel (.xlsx) file with embedded thumbnail previews
 * - Saves progress so you can resume if interrupted
 *
 * Usage:
 *   node scripts/scrape-finishline.mjs
 *   node scripts/scrape-finishline.mjs --url "https://www.finishline.com/store/men/shoes/_/N-1737dkj" --limit 50
 *   node scripts/scrape-finishline.mjs --headed --max-pages 5 --out ./data/finishline
 *
 * Notes:
 * - finishline.com uses bot protection. If you get blocked, run with --headed and solve any challenge once.
 * - Be respectful: this uses delays and modest concurrency.
 */

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createHash } from "node:crypto";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");

// ---------- CLI args ----------
function parseArgs(argv) {
  const args = {
    urls: [],
    limit: 0, // 0 = no limit
    maxPages: 20,
    out: path.join(ROOT, "data", "finishline-scrape"),
    headed: false,
    slowMo: 0,
    delayMs: 1200,
    concurrency: 2,
    downloadImages: true,
    resume: true,
    timeout: 60000,
    chromePath: "",
  };
  for (let i = 2; i < argv.length; i++) {
    const a = argv[i];
    const next = () => argv[++i];
    if (a === "--url") args.urls.push(next());
    else if (a === "--limit") args.limit = Number(next() || 0);
    else if (a === "--max-pages") args.maxPages = Number(next() || 20);
    else if (a === "--out") args.out = path.resolve(next());
    else if (a === "--headed") args.headed = true;
    else if (a === "--headless") args.headed = false;
    else if (a === "--slowmo") args.slowMo = Number(next() || 0);
    else if (a === "--delay") args.delayMs = Number(next() || 1200);
    else if (a === "--concurrency") args.concurrency = Math.max(1, Number(next() || 2));
    else if (a === "--no-images") args.downloadImages = false;
    else if (a === "--no-resume") args.resume = false;
    else if (a === "--timeout") args.timeout = Number(next() || 60000);
    else if (a === "--chrome") args.chromePath = next();
    else if (a === "--help" || a === "-h") {
      console.log(`Finish Line shoe scraper\n\nOptions:\n  --url <url>         Listing/category URL to scrape (repeatable). Default: men/women/kids shoes\n  --limit <n>         Max products to scrape (0 = all found)\n  --max-pages <n>     Max listing pages per category (default 20)\n  --out <dir>         Output directory (default data/finishline-scrape)\n  --headed            Show browser window (useful for bot challenges)\n  --slowmo <ms>       Slow down browser actions\n  --delay <ms>        Delay between page actions (default 1200)\n  --concurrency <n>    Product pages to scrape in parallel (default 2)\n  --no-images         Don't download images (still records URLs)\n  --no-resume         Ignore previous progress\n  --timeout <ms>      Page timeout (default 60000)\n  --chrome <path>     Path to Chrome/Edge executable\n`);
      process.exit(0);
    } else {
      console.warn(`Unknown arg: ${a}`);
    }
  }

  if (args.urls.length === 0) {
    args.urls = [
      "https://www.finishline.com/plp/mens-shoes",
      "https://www.finishline.com/plp/womens-shoes",
      "https://www.finishline.com/plp/kids-shoes",
    ];
  }
  return args;
}

const args = parseArgs(process.argv);

// ---------- paths ----------
const IMAGES_DIR = path.join(args.out, "images");
const PROGRESS_FILE = path.join(args.out, "progress.json");
const EXCEL_FILE = path.join(args.out, "finishline-shoes.xlsx");
const JSON_FILE = path.join(args.out, "finishline-shoes.json");

for (const dir of [args.out, IMAGES_DIR]) fs.mkdirSync(dir, { recursive: true });

// ---------- utils ----------
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const jitter = (ms) => sleep(ms + Math.floor(Math.random() * Math.max(250, ms * 0.4)));

function slugify(s) {
  return String(s || "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 80) || "item";
}

function hash(s) {
  return createHash("sha1").update(String(s)).digest("hex").slice(0, 10);
}

function absolutize(url, base = "https://www.finishline.com") {
  if (!url) return "";
  try {
    return new URL(url, base).toString();
  } catch {
    return String(url);
  }
}

function uniq(arr) {
  return [...new Set(arr.filter(Boolean))];
}

function cleanText(s) {
  return String(s || "").replace(/\s+/g, " ").trim();
}

function priceNumber(v) {
  if (v == null) return "";
  const m = String(v).replace(/,/g, "").match(/-?\d+(?:\.\d+)?/);
  return m ? Number(m[0]) : "";
}

function readJson(file, fallback) {
  try { return JSON.parse(fs.readFileSync(file, "utf8")); } catch { return fallback; }
}

function writeJson(file, data) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(data, null, 2));
}

function loadProgress() {
  if (!args.resume) return { products: {}, visitedListings: [] };
  const p = readJson(PROGRESS_FILE, null);
  if (p && typeof p === "object") return { products: p.products || {}, visitedListings: p.visitedListings || [] };
  return { products: {}, visitedListings: [] };
}

function saveProgress(progress) {
  writeJson(PROGRESS_FILE, progress);
}

function findChrome() {
  if (args.chromePath && fs.existsSync(args.chromePath)) return args.chromePath;
  const candidates = [
    process.env.CHROME_PATH,
    "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
    "C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe",
    path.join(process.env.LOCALAPPDATA || "", "Google\\Chrome\\Application\\chrome.exe"),
    "C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe",
    "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe",
  ].filter(Boolean);
  for (const c of candidates) {
    try { if (fs.existsSync(c)) return c; } catch {}
  }
  return "";
}

// ---------- image download ----------
async function downloadImage(url, destBase) {
  // destBase without extension
  const headers = {
    "user-agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
    "accept": "image/avif,image/webp,image/apng,image/*,*/*;q=0.8",
    "referer": "https://www.finishline.com/",
  };
  const res = await fetch(url, { headers, redirect: "follow" });
  if (!res.ok) throw new Error(`HTTP ${res.status} for image ${url}`);
  const ct = (res.headers.get("content-type") || "").toLowerCase();
  let ext = ".jpg";
  if (ct.includes("png")) ext = ".png";
  else if (ct.includes("webp")) ext = ".webp";
  else if (ct.includes("gif")) ext = ".gif";
  else if (ct.includes("avif")) ext = ".avif";
  else {
    const m = new URL(url).pathname.match(/\.(jpg|jpeg|png|webp|gif|avif)/i);
    if (m) ext = "." + m[1].toLowerCase().replace("jpeg", "jpg");
  }
  const buf = Buffer.from(await res.arrayBuffer());
  if (buf.length < 500) throw new Error("Image too small / invalid");
  const file = destBase + ext;
  fs.writeFileSync(file, buf);
  return file;
}

// ---------- extraction helpers (run in browser context) ----------
function browserExtractProducts() {
  const out = [];
  const seen = new Set();

  const push = (href, name) => {
    if (!href) return;
    let url;
    try { url = new URL(href, location.origin); } catch { return; }
    if (!/finishline\.com$/i.test(url.hostname.replace(/^www\./, "finishline.com"))) {
      // allow finishline.com and www.finishline.com only
      if (!url.hostname.endsWith("finishline.com")) return;
    }
    // Product pages contain /product/, /store/product/ or /p/
    if (!/\/(store\/)?(product|p)\//i.test(url.pathname)) return;
    url.hash = "";
    // keep style/color params if present (they identify variants)
    const key = url.toString();
    if (seen.has(key)) return;
    seen.add(key);
    out.push({ url: key, name: (name || "").trim() });
  };

  // Common selectors on finishline listing pages
  const anchors = document.querySelectorAll(
    [
      'a[href*="/store/product/"]',
      'a[href*="/product/"]',
      'a[href*="/p/"]',
      '[data-product-id] a[href]',
      '.product-card a[href]',
      '.productTile a[href]',
      '[class*="ProductCard"] a[href]',
      '[class*="productCard"] a[href]',
      '[class*="product-tile"] a[href]',
    ].join(",")
  );

  for (const a of anchors) {
    const href = a.getAttribute("href") || a.href;
    const card = a.closest('[data-product-id], .product-card, .productTile, [class*="ProductCard"], [class*="productCard"], [class*="product-tile"]') || a;
    const nameEl = card.querySelector('[class*="name"], [class*="Name"], [class*="title"], [class*="Title"], .product-name, h2, h3');
    const name = (nameEl ? nameEl.textContent : a.textContent) || "";
    push(href, name);
  }

  // Fallback: any anchor linking to a product path
  if (out.length === 0) {
    for (const a of document.querySelectorAll("a[href]")) {
      const href = a.getAttribute("href") || "";
      if (/\/(store\/)?(product|p)\//i.test(href)) push(href, a.textContent || "");
    }
  }

  return out;
}

function browserExtractProductDetail() {
  const clean = (s) => String(s || "").replace(/\s+/g, " ").trim();
  const uniq = (arr) => [...new Set(arr.filter(Boolean))];

  const meta = (sel, attr = "content") => {
    const el = document.querySelector(sel);
    return el ? clean(el.getAttribute(attr) || el.textContent || "") : "";
  };

  // --- JSON-LD ---
  const jsonLd = [];
  for (const s of document.querySelectorAll('script[type="application/ld+json"]')) {
    try {
      const parsed = JSON.parse(s.textContent || "");
      const items = Array.isArray(parsed) ? parsed : [parsed];
      for (const item of items) {
        if (item && item["@graph"]) jsonLd.push(...(Array.isArray(item["@graph"]) ? item["@graph"] : [item["@graph"]]));
        else jsonLd.push(item);
      }
    } catch {}
  }
  const productLd = jsonLd.find((x) => {
    const t = x && x["@type"];
    return t === "Product" || (Array.isArray(t) && t.includes("Product"));
  }) || null;

  // --- __NEXT_DATA__ / other state blobs ---
  let nextData = null;
  try {
    const el = document.getElementById("__NEXT_DATA__");
    if (el) nextData = JSON.parse(el.textContent || "");
  } catch {}

  // Try to find a product-like object in window state
  function findProductObject(obj, depth = 0) {
    if (!obj || depth > 6) return null;
    if (Array.isArray(obj)) {
      for (const v of obj) { const r = findProductObject(v, depth + 1); if (r) return r; }
      return null;
    }
    if (typeof obj === "object") {
      // heuristic: looks like a product
      const hasName = typeof obj.name === "string" || typeof obj.productName === "string" || typeof obj.displayName === "string";
      const hasStyle = obj.styleId || obj.styleNumber || obj.productId || obj.sku || obj.model;
      const hasImages = obj.images || obj.imageUrls || obj.media || obj.assets;
      if (hasName && (hasStyle || hasImages)) return obj;
      for (const k of Object.keys(obj)) {
        if (/product|pdp|selectedStyle/i.test(k)) {
          const r = findProductObject(obj[k], depth + 1);
          if (r) return r;
        }
      }
    }
    return null;
  }

  let stateProduct = null;
  try {
    const candidates = [
      nextData,
      window.__PRELOADED_STATE__,
      window.__INITIAL_STATE__,
      window.digitalData,
      window.pageData,
    ].filter(Boolean);
    for (const c of candidates) {
      stateProduct = findProductObject(c, 0);
      if (stateProduct) break;
    }
  } catch {}

  // --- DOM fallbacks ---
  const title = clean(
    meta('meta[property="og:title"]') ||
    meta('meta[name="twitter:title"]') ||
    (document.querySelector("h1") ? document.querySelector("h1").textContent : "") ||
    document.title
  ).replace(/\s*[|\-–]\s*Finish Line.*$/i, "").trim();

  const brand = clean(
    (productLd && productLd.brand && (productLd.brand.name || productLd.brand)) ||
    meta('[itemprop="brand"]', "content") ||
    (document.querySelector('[class*="brand"], [data-testid*="brand"]') ? document.querySelector('[class*="brand"], [data-testid*="brand"]').textContent : "")
  );

  const description = clean(
    (productLd && productLd.description) ||
    meta('meta[name="description"]') ||
    meta('meta[property="og:description"]') ||
    (document.querySelector('[class*="description"], [data-testid*="description"]') ? document.querySelector('[class*="description"], [data-testid*="description"]').textContent : "")
  );

  // Price
  let price = "";
  let salePrice = "";
  let currency = "USD";
  try {
    const offers = productLd && productLd.offers;
    const offerList = Array.isArray(offers) ? offers : offers ? [offers] : [];
    for (const o of offerList.flatMap(o => (o && o.offers) ? (Array.isArray(o.offers) ? o.offers : [o.offers]) : [o])) {
      if (!o) continue;
      if (o.priceCurrency) currency = o.priceCurrency;
      if (o.price) {
        const p = Number(o.price);
        if (!Number.isNaN(p)) {
          if (!salePrice) salePrice = p;
        }
      }
    }
  } catch {}

  const priceTextCandidates = [
    ...document.querySelectorAll('[class*="price"], [class*="Price"], [data-testid*="price"]')
  ].map(el => clean(el.textContent)).filter(Boolean);
  const allPrices = [];
  for (const t of priceTextCandidates) {
    const matches = t.match(/\$\s*\d+(?:\.\d{2})?/g) || [];
    for (const m of matches) allPrices.push(m);
  }
  const uniqPrices = uniq(allPrices);
  if (!price && uniqPrices.length > 0) {
    // usually [sale, original] or just [price]
    if (uniqPrices.length === 1) { price = uniqPrices[0]; salePrice = salePrice || uniqPrices[0]; }
    else { salePrice = salePrice || uniqPrices[0]; price = uniqPrices[uniqPrices.length - 1]; }
  }
  if (!price) price = meta('[itemprop="price"]') || "";
  if (!salePrice) salePrice = price;

  // SKU / style / productId
  const sku = clean(
    (productLd && (productLd.sku || productLd.mpn || productLd.productID)) ||
    meta('[itemprop="sku"]') ||
    (stateProduct && (stateProduct.styleId || stateProduct.styleNumber || stateProduct.sku || stateProduct.productId)) ||
    ""
  );

  // Color
  const color = clean(
    (productLd && productLd.color) ||
    meta('[itemprop="color"]') ||
    (document.querySelector('[class*="colorName"], [class*="selectedColor"], [data-testid*="color"]') ? document.querySelector('[class*="colorName"], [class*="selectedColor"], [data-testid*="color"]').textContent : "") ||
    ""
  );

  // Sizes
  const sizes = [];
  const sizeSelectors = [
    '[class*="size"] button', '[class*="size"] option', '[class*="Size"] button',
    '[data-testid*="size"]', 'button[aria-label*="Size"]', '[class*="sizeTile"]',
    'input[name*="size"] + label', '.size-selector li', '[class*="swatch"][class*="size"]'
  ];
  for (const sel of sizeSelectors) {
    for (const el of document.querySelectorAll(sel)) {
      const t = clean(el.textContent || el.getAttribute("aria-label") || el.getAttribute("value") || "");
      // size-like token (number, or number.number, or like M/L etc but for shoes mostly numbers)
      if (t && t.length <= 12 && /(\d|XS|S|M|L|XL|XXL)/i.test(t) && !/select|size guide|fit/i.test(t)) {
        sizes.push(t.replace(/^size\s*/i, "").trim());
      }
    }
  }
  // also look in JSON-LD offers
  try {
    const offers = productLd && productLd.offers;
    const offerList = Array.isArray(offers) ? offers : offers ? [offers] : [];
    for (const o of offerList.flatMap(o => (o && o.offers) ? (Array.isArray(o.offers) ? o.offers : [o.offers]) : [o])) {
      if (o && o.size) sizes.push(clean(String(o.size)));
    }
  } catch {}

  // Images
  const images = [];
  const addImg = (u) => {
    if (!u || typeof u !== "string") return;
    if (u.startsWith("data:")) return;
    try {
      const url = new URL(u, location.origin);
      if (!/^https?:$/.test(url.protocol)) return;
      // skip icons/placeholders
      if (/logo|icon|sprite|pixel|placeholder|blank/i.test(url.pathname)) return;
      images.push(url.toString());
    } catch {}
  };

  // JSON-LD images
  try {
    if (productLd && productLd.image) {
      const imgs = Array.isArray(productLd.image) ? productLd.image : [productLd.image];
      for (const img of imgs) addImg(typeof img === "string" ? img : (img && img.url));
    }
  } catch {}

  // og image
  addImg(meta('meta[property="og:image"]'));
  addImg(meta('meta[property="og:image:secure_url"]'));

  // DOM images (product gallery)
  const imgSelectors = [
    '[class*="product"] img[src]',
    '[class*="gallery"] img[src]',
    '[class*="Gallery"] img[src]',
    '[class*="carousel"] img[src]',
    '[class*="Carousel"] img[src]',
    '[data-testid*="image"] img[src]',
    'img[class*="product"][src]',
    'picture source[srcset]',
    'img[src*="finishline"]',
  ];
  for (const sel of imgSelectors) {
    for (const el of document.querySelectorAll(sel)) {
      addImg(el.getAttribute("src") || el.getAttribute("data-src") || el.getAttribute("data-lazy"));
      const srcset = el.getAttribute("srcset") || el.getAttribute("data-srcset") || "";
      for (const part of srcset.split(",")) {
        const u = part.trim().split(/\s+/)[0];
        if (u) addImg(u);
      }
    }
  }

  // try to pull bigger versions (finishline often uses width params)
  const normalizedImages = uniq(images).map((u) => {
    try {
      const url = new URL(u);
      // common CDN params - request larger image
      if (url.searchParams.has("w")) url.searchParams.set("w", "1200");
      if (url.searchParams.has("wid")) url.searchParams.set("wid", "1200");
      if (url.searchParams.has("hei")) url.searchParams.set("hei", "1200");
      if (url.searchParams.has("width")) url.searchParams.set("width", "1200");
      return url.toString();
    } catch { return u; }
  });

  // Breadcrumb / category
  const breadcrumbs = [];
  for (const el of document.querySelectorAll('[class*="breadcrumb"] a, nav[aria-label*="Breadcrumb"] a, [itemtype*="BreadcrumbList"] [itemprop="name"]')) {
    const t = clean(el.textContent);
    if (t && !/home/i.test(t)) breadcrumbs.push(t);
  }

  // rating
  let rating = "";
  let reviewCount = "";
  try {
    const agg = productLd && productLd.aggregateRating;
    if (agg) {
      rating = agg.ratingValue || "";
      reviewCount = agg.reviewCount || agg.ratingCount || "";
    }
  } catch {}

  return {
    name: title,
    brand,
    description,
    price: price || (salePrice ? String(salePrice) : ""),
    salePrice: salePrice || price || "",
    currency,
    sku,
    color,
    sizes: uniq(sizes),
    images: uniq(normalizedImages),
    breadcrumbs,
    rating: String(rating || ""),
    reviewCount: String(reviewCount || ""),
    url: location.href,
  };
}

// ---------- main ----------
async function main() {
  console.log("Finish Line scraper starting...");
  console.log(`Output: ${args.out}`);
  console.log(`Categories: ${args.urls.length}`);
  console.log(`Headed: ${args.headed} | Download images: ${args.downloadImages} | Resume: ${args.resume}`);

  let playwright;
  try {
    playwright = await import("playwright");
  } catch (e) {
    console.error("Playwright is not installed. Run: npm install --save-dev playwright");
    console.error("Then re-run this script. If you want Playwright to download browsers: npx playwright install chromium");
    console.error("This script is configured to use your installed Chrome/Edge via executablePath, so browser download is usually not required.");
    process.exit(1);
  }

  const chromePath = findChrome();
  if (!chromePath) {
    console.error("Could not find Chrome/Edge. Install Chrome or pass --chrome \"C:\\Path\\to\\chrome.exe\"");
    process.exit(1);
  }
  console.log(`Using browser: ${chromePath}`);

  const browser = await playwright.chromium.launch({
    executablePath: chromePath,
    headless: !args.headed,
    slowMo: args.slowMo || 0,
    args: [
      "--disable-blink-features=AutomationControlled",
      "--no-first-run",
      "--no-default-browser-check",
    ],
  });

  const context = await browser.newContext({
    viewport: { width: 1366, height: 900 },
    userAgent: "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
    locale: "en-US",
    timezoneId: "America/New_York",
    extraHTTPHeaders: {
      "accept": "text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,image/apng,*/*;q=0.8,application/signed-exchange;v=b3;q=0.7",
      "accept-language": "en-US,en;q=0.9",
      "sec-ch-ua": '"Google Chrome";v="131", "Chromium";v="131", "Not_A Brand";v="24"',
      "sec-ch-ua-mobile": "?0",
      "sec-ch-ua-platform": '"Windows"',
      "sec-fetch-dest": "document",
      "sec-fetch-mode": "navigate",
      "sec-fetch-site": "none",
      "sec-fetch-user": "?1",
      "upgrade-insecure-requests": "1",
    },
  });

  // Small stealth tweaks
  await context.addInitScript(() => {
    Object.defineProperty(navigator, "webdriver", { get: () => undefined });
    // @ts-ignore
    window.chrome = window.chrome || { runtime: {} };
    const origQuery = navigator.permissions && navigator.permissions.query;
    if (origQuery) {
      navigator.permissions.query = (p) =>
        p && p.name === "notifications"
          ? Promise.resolve({ state: Notification.permission })
          : origQuery.call(navigator.permissions, p);
    }
    Object.defineProperty(navigator, "plugins", { get: () => [1, 2, 3, 4, 5] });
    Object.defineProperty(navigator, "languages", { get: () => ["en-US", "en"] });
  });

  const progress = loadProgress();
  const productsByUrl = progress.products; // url -> product record
  const seenProductUrls = new Set(Object.keys(productsByUrl));

  const save = () => saveProgress({ products: productsByUrl, visitedListings: progress.visitedListings || [] });

  async function acceptCookies(page) {
    try {
      const selectors = [
        '#onetrust-accept-btn-handler',
        'button#onetrust-accept-btn-handler',
        'button:has-text("Accept All")',
        'button:has-text("Accept Cookies")',
        'button:has-text("Accept")',
        '[aria-label="Accept cookies"]',
      ];
      for (const sel of selectors) {
        const loc = page.locator(sel).first();
        if (await loc.isVisible({ timeout: 1000 }).catch(() => false)) {
          await loc.click({ timeout: 2000 }).catch(() => {});
          await sleep(500);
          break;
        }
      }
    } catch {}
  }

  async function gentleScroll(page) {
    try {
      await page.evaluate(async () => {
        await new Promise((resolve) => {
          let total = 0;
          const distance = 700;
          const timer = setInterval(() => {
            window.scrollBy(0, distance);
            total += distance;
            if (total >= document.body.scrollHeight + 800) {
              clearInterval(timer);
              resolve();
            }
          }, 250);
          setTimeout(() => { clearInterval(timer); resolve(); }, 8000);
        });
      });
    } catch {}
  }

  async function collectListingProducts(listingUrl) {
    const page = await context.newPage();
    page.setDefaultTimeout(args.timeout);
    const found = new Map(); // url -> {url,name}

    try {
      console.log(`\n[listing] ${listingUrl}`);
      await page.goto(listingUrl, { waitUntil: "domcontentloaded", timeout: args.timeout });
      await jitter(1500);
      await acceptCookies(page);
      await jitter(1000);

      // detect block page
      const title = await page.title().catch(() => "");
      const bodyText = await page.locator("body").innerText().catch(() => "");
      if (/access denied|forbidden|just a moment|verify you are human/i.test(title + " " + bodyText.slice(0, 500))) {
        console.warn("  !! Bot protection / access denied detected.");
        console.warn("  !! Try running with --headed and solve the challenge in the browser window.");
        if (args.headed) {
          console.warn("  Waiting 30s for manual challenge solve...");
          await sleep(30000);
        } else {
          await page.close();
          return [];
        }
      }

      let pageNum = 0;
      let stagnantRounds = 0;

      while (pageNum < args.maxPages) {
        pageNum++;
        await gentleScroll(page);
        await jitter(800);

        // Try clicking "Load More" / "Show More" style buttons if present
        for (const sel of [
          'button:has-text("Load More")',
          'button:has-text("Show More")',
          'a:has-text("Load More")',
          '[class*="loadMore"] button',
          '[data-testid*="load-more"]',
        ]) {
          const btn = page.locator(sel).first();
          if (await btn.isVisible({ timeout: 500 }).catch(() => false)) {
            await btn.click({ timeout: 3000 }).catch(() => {});
            await jitter(1500);
          }
        }

        const items = await page.evaluate(browserExtractProducts).catch(() => []);
        const before = found.size;
        for (const it of items) {
          if (!it || !it.url) continue;
          found.set(it.url, { url: it.url, name: cleanText(it.name), sourceListing: listingUrl });
        }
        console.log(`  page/scroll ${pageNum}: found ${items.length} links, total unique ${found.size}`);

        if (found.size === before) stagnantRounds++;
        else stagnantRounds = 0;

        // Stop conditions
        if (args.limit > 0 && found.size >= args.limit) break;
        if (stagnantRounds >= 3) break;

        // Try pagination: next page link
        const nextSelectors = [
          'a[aria-label="Next"]',
          'a[rel="next"]',
          'button[aria-label="Next"]',
          'a:has-text("Next")',
          '[class*="pagination"] a[class*="next"]',
          '[class*="Pagination"] a:last-child',
        ];
        let clickedNext = false;
        for (const sel of nextSelectors) {
          const next = page.locator(sel).first();
          const visible = await next.isVisible({ timeout: 500 }).catch(() => false);
          if (!visible) continue;
          const disabled = await next.getAttribute("disabled").catch(() => null);
          const ariaDisabled = await next.getAttribute("aria-disabled").catch(() => null);
          if (disabled != null || ariaDisabled === "true") continue;
          const href = await next.getAttribute("href").catch(() => null);
          if (href) {
            const nextUrl = absolutize(href, listingUrl);
            if (nextUrl && nextUrl !== page.url()) {
              await page.goto(nextUrl, { waitUntil: "domcontentloaded", timeout: args.timeout }).catch(() => {});
              await jitter(args.delayMs);
              clickedNext = true;
              break;
            }
          } else {
            await next.click({ timeout: 3000 }).catch(() => {});
            await jitter(args.delayMs);
            clickedNext = true;
            break;
          }
        }

        // If no next button, try URL param pagination (?No=40 / &page=2) for FinishLine-style sites
        if (!clickedNext) {
          const url = new URL(page.url());
          const noParam = url.searchParams.get("No");
          const pageParam = url.searchParams.get("page");
          if (noParam !== null) {
            url.searchParams.set("No", String(Number(noParam) + 40));
            const nextUrl = url.toString();
            if (nextUrl !== page.url()) {
              await page.goto(nextUrl, { waitUntil: "domcontentloaded", timeout: args.timeout }).catch(() => {});
              await jitter(args.delayMs);
              // If we got redirected back or same content, stagnantRounds will catch it
              continue;
            }
          } else if (pageParam !== null) {
            url.searchParams.set("page", String(Number(pageParam) + 1));
            await page.goto(url.toString(), { waitUntil: "domcontentloaded", timeout: args.timeout }).catch(() => {});
            await jitter(args.delayMs);
            continue;
          } else {
            // try adding No=40
            if (pageNum === 1 && found.size > 0) {
              url.searchParams.set("No", "40");
              const nextUrl = url.toString();
              await page.goto(nextUrl, { waitUntil: "domcontentloaded", timeout: args.timeout }).catch(() => {});
              await jitter(args.delayMs);
              // check if content changed; if not stagnantRounds will stop us
              continue;
            }
            break;
          }
        }
      }

      console.log(`  total unique products from listing: ${found.size}`);
      return [...found.values()];
    } finally {
      await page.close().catch(() => {});
    }
  }

  // ---------- collect all product links ----------
  const allListings = [];
  for (const url of args.urls) {
    try {
      const items = await collectListingProducts(url);
      for (const it of items) {
        if (!seenProductUrls.has(it.url)) {
          allListings.push(it);
          seenProductUrls.add(it.url);
        } else {
          // keep it in list? no, already seen (maybe scraped). but include for scraping if not done
          allListings.push(it);
        }
      }
      (progress.visitedListings ||= []).push({ url, at: new Date().toISOString(), count: items.length });
      save();
    } catch (err) {
      console.error(`  listing error: ${err.message}`);
    }
    await jitter(args.delayMs);
  }

  // Deduplicate by URL while preserving order
  const seen = new Set();
  const productLinks = [];
  for (const it of allListings) {
    if (seen.has(it.url)) continue;
    seen.add(it.url);
    productLinks.push(it);
  }

  const toScrape = productLinks.filter((p) => {
    const existing = productsByUrl[p.url];
    return !existing || existing.status !== "done";
  });

  const limited = args.limit > 0 ? toScrape.slice(0, args.limit) : toScrape;
  console.log(`\nTotal product links: ${productLinks.length}`);
  console.log(`Already scraped: ${Object.values(productsByUrl).filter(p => p.status === "done").length}`);
  console.log(`To scrape now: ${limited.length}`);

  // ---------- scrape product pages ----------
  let doneCount = 0;
  let errorCount = 0;

  async function scrapeOne(link, index) {
    const url = link.url;
    const existing = productsByUrl[url];
    if (existing && existing.status === "done") return existing;

    const page = await context.newPage();
    page.setDefaultTimeout(args.timeout);
    try {
      console.log(`[${index + 1}/${limited.length}] ${url}`);
      await page.goto(url, { waitUntil: "domcontentloaded", timeout: args.timeout });
      await jitter(1200);
      await acceptCookies(page);

      // wait a bit for dynamic content
      await page.waitForLoadState("networkidle", { timeout: 10000 }).catch(() => {});
      await jitter(600);

      // bot check
      const title = await page.title().catch(() => "");
      const bodyText = await page.locator("body").innerText().catch(() => "");
      if (/access denied|forbidden|just a moment|verify you are human/i.test(title + " " + bodyText.slice(0, 400))) {
        throw new Error("Blocked by bot protection (try --headed)");
      }

      // scroll to load images
      await gentleScroll(page);
      await jitter(500);

      const detail = await page.evaluate(browserExtractProductDetail);
      detail.sourceListing = link.sourceListing || "";
      detail.scrapedAt = new Date().toISOString();

      // Normalize / enrich
      detail.name = cleanText(detail.name || link.name || "");
      detail.brand = cleanText(detail.brand || "");
      detail.sku = cleanText(detail.sku || "");
      detail.color = cleanText(detail.color || "");
      detail.description = cleanText(detail.description || "");
      detail.category = (detail.breadcrumbs || []).join(" > ");
      detail.price = detail.price || "";
      detail.salePrice = detail.salePrice || "";
      detail.sizes = uniq((detail.sizes || []).map(s => cleanText(s)).filter(Boolean));
      detail.images = uniq((detail.images || []).map(String).filter(Boolean));
      detail.status = "done";
      detail.error = "";
      detail.localImages = [];

      // Derive SKU from URL if missing
      if (!detail.sku) {
        const m = url.match(/styleId=([^&]+)/i) || url.match(/productId=([^&]+)/i) || url.match(/\/([A-Z0-9]{5,})[-_]/i);
        if (m) detail.sku = m[1];
      }
      if (!detail.sku) {
        const seg = new URL(url).pathname.split("/").filter(Boolean).pop() || "";
        detail.sku = seg.slice(0, 60);
      }

      productsByUrl[url] = detail;
      doneCount++;
      save();
      console.log(`  -> ${detail.name || "(no name)"} | ${detail.brand} | ${detail.sku} | ${detail.images.length} images | ${detail.sizes.length} sizes`);
      return detail;
    } catch (err) {
      errorCount++;
      console.error(`  !! error: ${err.message}`);
      productsByUrl[url] = {
        ...(productsByUrl[url] || {}),
        url,
        name: link.name || (productsByUrl[url] && productsByUrl[url].name) || "",
        sourceListing: link.sourceListing || "",
        status: "error",
        error: err.message,
        scrapedAt: new Date().toISOString(),
        images: (productsByUrl[url] && productsByUrl[url].images) || [],
        localImages: (productsByUrl[url] && productsByUrl[url].localImages) || [],
        sizes: (productsByUrl[url] && productsByUrl[url].sizes) || [],
      };
      save();
      return productsByUrl[url];
    } finally {
      await page.close().catch(() => {});
    }
  }

  // Scrape with small concurrency
  const queue = [...limited];
  let cursor = 0;
  async function worker() {
    while (cursor < queue.length) {
      const i = cursor++;
      const link = queue[i];
      await scrapeOne(link, i);
      await jitter(args.delayMs);
    }
  }
  const workers = Array.from({ length: Math.min(args.concurrency, queue.length || 1) }, () => worker());
  await Promise.all(workers);

  // ---------- download images ----------
  const allDone = Object.values(productsByUrl).filter((p) => p && (p.status === "done" || p.status === "error"));
  if (args.downloadImages) {
    console.log(`\nDownloading images...`);
    let imgCount = 0;
    for (const product of allDone) {
      if (!product || !Array.isArray(product.images) || product.images.length === 0) continue;
      const folderName = slugify(product.sku || product.name || "product") + "-" + hash(product.url || product.sku || product.name);
      const folder = path.join(IMAGES_DIR, folderName);
      fs.mkdirSync(folder, { recursive: true });
      product.localImages = product.localImages || [];

      for (let i = 0; i < product.images.length; i++) {
        const imgUrl = product.images[i];
        // skip if already downloaded
        const existing = (product.localImages || []).find((x) => x.sourceUrl === imgUrl && x.file && fs.existsSync(x.file));
        if (existing) continue;
        const base = path.join(folder, `img-${String(i + 1).padStart(2, "0")}`);
        try {
          const file = await downloadImage(imgUrl, base);
          product.localImages.push({ sourceUrl: imgUrl, file });
          imgCount++;
          if (imgCount % 10 === 0) console.log(`  downloaded ${imgCount} images...`);
        } catch (err) {
          product.localImages.push({ sourceUrl: imgUrl, file: "", error: err.message });
        }
        await sleep(150); // small delay between image downloads
      }
      product.imageFolder = folder;
      save();
    }
    console.log(`Images downloaded: ${imgCount}`);
  }

  // ---------- export ----------
  await exportExcel(productsByUrl);
  exportJson(productsByUrl);

  await context.close().catch(() => {});
  await browser.close().catch(() => {});

  const done = Object.values(productsByUrl).filter(p => p.status === "done").length;
  const errs = Object.values(productsByUrl).filter(p => p.status === "error").length;
  console.log(`\nDone. Scraped: ${done} | Errors: ${errs}`);
  console.log(`Excel: ${EXCEL_FILE}`);
  console.log(`JSON:  ${JSON_FILE}`);
  console.log(`Images: ${IMAGES_DIR}`);
}

function exportJson(productsByUrl) {
  const list = Object.values(productsByUrl).sort((a, b) => String(a.name || "").localeCompare(String(b.name || "")));
  writeJson(JSON_FILE, { scrapedAt: new Date().toISOString(), count: list.length, products: list });
}

async function exportExcel(productsByUrl) {
  let ExcelJS;
  try {
    ExcelJS = (await import("exceljs")).default;
  } catch (e) {
    console.error("exceljs not installed, skipping Excel export. Run: npm install --save-dev exceljs");
    return;
  }

  const list = Object.values(productsByUrl).sort((a, b) => {
    const ba = String(a.brand || ""), bb = String(b.brand || "");
    if (ba !== bb) return ba.localeCompare(bb);
    return String(a.name || "").localeCompare(String(b.name || ""));
  });

  const wb = new ExcelJS.Workbook();
  wb.creator = "FinishLine Scraper";
  wb.created = new Date();

  const ws = wb.addWorksheet("Shoes", { views: [{ state: "frozen", ySplit: 1 }] });

  ws.columns = [
    { header: "#", key: "idx", width: 5 },
    { header: "Thumbnail", key: "thumb", width: 18 },
    { header: "Name", key: "name", width: 40 },
    { header: "Brand", key: "brand", width: 18 },
    { header: "Style/SKU", key: "sku", width: 20 },
    { header: "Color", key: "color", width: 22 },
    { header: "Sale Price", key: "salePrice", width: 12 },
    { header: "Original Price", key: "price", width: 14 },
    { header: "Currency", key: "currency", width: 9 },
    { header: "Sizes", key: "sizes", width: 30 },
    { header: "Category", key: "category", width: 35 },
    { header: "Product URL", key: "url", width: 50 },
    { header: "Image URLs", key: "imageUrls", width: 60 },
    { header: "Local Image Files", key: "localImages", width: 60 },
    { header: "Description", key: "description", width: 60 },
    { header: "Rating", key: "rating", width: 8 },
    { header: "Reviews", key: "reviewCount", width: 9 },
    { header: "Scraped At", key: "scrapedAt", width: 22 },
    { header: "Status", key: "status", width: 10 },
    { header: "Error", key: "error", width: 40 },
  ];

  // Header style
  const headerRow = ws.getRow(1);
  headerRow.height = 22;
  headerRow.font = { bold: true, color: { argb: "FFFFFFFF" } };
  headerRow.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FF111111" } };
  headerRow.alignment = { vertical: "middle" };

  for (let i = 0; i < list.length; i++) {
    const p = list[i] || {};
    const localFiles = (p.localImages || []).map(x => x.file).filter(Boolean);
    const rowIndex = i + 2; // 1-based, header is row 1
    const row = ws.addRow({
      idx: i + 1,
      thumb: "",
      name: p.name || "",
      brand: p.brand || "",
      sku: p.sku || "",
      color: p.color || "",
      salePrice: p.salePrice || "",
      price: p.price || "",
      currency: p.currency || "USD",
      sizes: (p.sizes || []).join(", "),
      category: p.category || "",
      url: p.url || "",
      imageUrls: (p.images || []).join(" | "),
      localImages: localFiles.join(" | "),
      description: p.description || "",
      rating: p.rating || "",
      reviewCount: p.reviewCount || "",
      scrapedAt: p.scrapedAt || "",
      status: p.status || "",
      error: p.error || "",
    });

    row.height = 70;
    row.alignment = { vertical: "top", wrapText: true };

    // hyperlink for URL
    if (p.url) {
      const cell = row.getCell("url");
      cell.value = { text: p.url, hyperlink: p.url };
      cell.font = { color: { argb: "FF0563C1" }, underline: true };
    }

    // Embed thumbnail (first downloaded image)
    const firstImage = localFiles.find((f) => /\.(jpg|jpeg|png|gif)$/i.test(f) && fs.existsSync(f));
    if (firstImage) {
      try {
        const ext = path.extname(firstImage).toLowerCase().replace(".", "");
        const extNorm = ext === "jpg" ? "jpeg" : ext;
        if (["jpeg", "png", "gif"].includes(extNorm)) {
          const imageId = wb.addImage({ filename: firstImage, extension: extNorm });
          // place image in the Thumbnail column (col B, index 1)
          ws.addImage(imageId, {
            tl: { col: 1.05, row: rowIndex - 1 + 0.05 },
            ext: { width: 90, height: 90 },
            editAs: "oneCell",
          });
        }
      } catch (e) {
        // skip thumbnail errors (e.g. webp not supported by exceljs)
      }
    }
  }

  // Auto-filter
  ws.autoFilter = { from: "A1", to: `T1` };

  await wb.xlsx.writeFile(EXCEL_FILE);
  console.log(`Excel written: ${EXCEL_FILE} (${list.length} rows)`);
}

main().catch((err) => {
  console.error("Fatal error:", err);
  process.exit(1);
});
