// ==UserScript==
// @name         Finish Line Shoe Exporter (Sneakwise)
// @namespace    https://finishline.com/
// @version      1.1.0
// @description  One-click Save buttons on Finish Line shoe cards: grabs name, brand, price, SKU and downloads the images with clean filenames. Also exports JSON/CSV for Excel.
// @match        https://www.finishline.com/*
// @grant        GM_download
// @grant        GM_setValue
// @grant        GM_getValue
// @run-at       document-idle
// ==/UserScript==

/*
 * Runs ONLY on finishline.com in your own logged-in browser session.
 * Does not bypass challenges, rotate IPs, or make background requests to protected pages.
 * It simply automates the repetitive "save this shoe + its images" clicks.
 *
 * How to use:
 * 1. Install Tampermonkey in Chrome/Edge, then import this file.
 * 2. Open any Finish Line shoe listing (e.g. https://www.finishline.com/plp/mens-shoes).
 * 3. Click the yellow "Save shoe" button on any card, OR use the panel's
 *    "Collect + download page" to grab everything on the current page in one click.
 * 4. Click "Export data (.json)" or "Download CSV", then run the importer for a full
 *    Excel workbook with embedded thumbnails:
 *      node scripts/import-finishline-data.mjs "<downloaded .json>"
 */

(function () {
  "use strict";

  const STORE_KEY = "sneakwise_finishline_products_v1";
  const PANEL_ID = "sneakwise-export-panel";
  const BTN_ATTR = "data-sneakwise-btn";
  let collected = loadCollected();
  const decorated = new WeakSet();

  function loadCollected() {
    try {
      const raw = localStorage.getItem(STORE_KEY);
      const parsed = raw ? JSON.parse(raw) : {};
      return parsed && typeof parsed === "object" ? parsed : {};
    } catch { return {}; }
  }
  function saveCollected() {
    try { localStorage.setItem(STORE_KEY, JSON.stringify(collected)); } catch {}
  }
  const clean = (s) => String(s || "").replace(/\s+/g, " ").trim();
  const uniq = (a) => [...new Set(a.filter(Boolean))];
  const slug = (s) => clean(s).toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 70) || "shoe";
  const status = () => document.getElementById("sneakwise-status");

  function setStatus(msg) {
    const el = status();
    if (el) el.textContent = msg;
  }

  function isProductImage(url) {
    if (!url || typeof url !== "string" || !/^https?:/i.test(url)) return false;
    if (!/(media\.finishline\.com|media\.jdsports\.com|finishline\.a\.bigcontent\.io|images\.finishline\.com)/i.test(url)) return false;
    if (/(logo|icon|sprite|pixel|banner|tile|brand|nav|footer|avatar|placeholder)/i.test(url)) return false;
    return true;
  }

  function bestImageUrl(el) {
    const candidates = [];
    const pick = (u) => { if (isProductImage(u)) candidates.push(u); };
    if (el.tagName === "IMG" || el.tagName === "SOURCE") {
      pick(el.getAttribute("src") || el.getAttribute("data-src") || el.getAttribute("data-lazy-src"));
      const srcset = el.getAttribute("srcset") || el.getAttribute("data-srcset") || "";
      for (const part of srcset.split(",")) pick(part.trim().split(/\s+/)[0]);
    } else {
      for (const img of el.querySelectorAll("img, source")) {
        pick(img.getAttribute("src") || img.getAttribute("data-src") || img.getAttribute("data-lazy-src"));
        const ss = img.getAttribute("srcset") || img.getAttribute("data-srcset") || "";
        for (const part of ss.split(",")) pick(part.trim().split(/\s+/)[0]);
      }
    }
    return uniq(candidates).sort((a, b) => b.length - a.length)[0] || "";
  }

  function priceFromText(text) {
    return (String(text || "").match(/\$\s*\d+(?:\.\d{2})?/g) || [])
      .map(p => Number(p.replace(/[^\d.]/g, "")))
      .filter(n => !Number.isNaN(n));
  }

  function extractCard(card) {
    const link = card.matches("a[href]") ? card : card.querySelector('a[href*="/p/"], a[href*="/product/"], a[href*="/store/product/"]');
    let url = link ? new URL(link.getAttribute("href"), location.origin).toString() : "";
    if (url) url = url.split("#")[0];

    let name = "", brand = "", sku = "", color = "", price = "", salePrice = "", description = "";
    const ld = card.querySelector('script[type="application/ld+json"]');
    if (ld) {
      try {
        const data = JSON.parse(ld.textContent || "");
        const p = Array.isArray(data) ? data.find(x => x && x["@type"] === "Product") : data;
        if (p && (p["@type"] === "Product" || p.name)) {
          name = clean(p.name);
          brand = clean(p.brand && (p.brand.name || p.brand));
          sku = clean(p.sku || p.mpn || p.productID);
          color = clean(p.color);
          description = clean(p.description);
          const offers = Array.isArray(p.offers) ? p.offers : p.offers ? [p.offers] : [];
          const nums = offers.map(o => Number(o && o.price)).filter(n => !Number.isNaN(n) && n > 0);
          if (nums.length) salePrice = String(Math.min(...nums));
        }
      } catch {}
    }

    const text = clean(card.innerText || card.textContent || "");
    if (!name) {
      const titleEl = card.querySelector('[class*="name"], [class*="Name"], [class*="title"], [class*="Title"], h2, h3, h4, a[title]');
      name = clean((titleEl && (titleEl.getAttribute("title") || titleEl.textContent)) || "");
      if (!name && link) name = clean(link.getAttribute("aria-label") || link.getAttribute("title") || link.textContent || "");
    }
    if (!brand) {
      const m = name.match(/^([A-Za-z0-9 .&'-]{2,25}?)\s+[A-Z0-9]/);
      if (m) brand = clean(m[1]);
    }
    const nums = uniq(priceFromText(text)).sort((a, b) => a - b);
    if (nums.length) {
      salePrice = salePrice || String(nums[0]);
      price = price || String(nums[nums.length - 1]);
    }

    const images = uniq([...card.querySelectorAll("img, source")].map(bestImageUrl).filter(Boolean));
    if (!images.length) images.push(bestImageUrl(card));

    if (!name && !images.length) return null;
    if (!url) url = `${location.origin}/plp-export/${slug(name || sku || images[0])}`;
    if (!sku) {
      const m = url.match(/([A-Z0-9]{5,})(?:[-_]|$)/i) || url.match(/styleId=([^&]+)/i);
      sku = m ? m[1] : "";
    }

    return {
      url, name: name || sku || "Unknown shoe", brand, sku, color,
      price, salePrice, currency: "USD", sizes: [], category: "", description,
      images, imageFiles: [], scrapedAt: new Date().toISOString(),
      status: "done", localImages: [], sourceListing: location.href,
    };
  }

  function mergeProduct(p) {
    const prev = collected[p.url];
    const merged = prev
      ? { ...p, ...prev, images: uniq([...(prev.images || []), ...p.images]), localImages: prev.localImages || [] }
      : p;
    collected[p.url] = merged;
    saveCollected();
    return merged;
  }

  function getCards() {
    const candidates = [];
    const selectors = [
      '[data-testid*="product"]', '[data-testid*="Product"]',
      '[class*="product-card"]', '[class*="productCard"]', '[class*="ProductCard"]',
      '[class*="product-tile"]', '[class*="productTile"]', '[class*="ProductTile"]',
      '[class*="product-item"]', '[class*="ProductItem"]',
      'article:has(img)', 'li:has(img)',
    ];
    for (const sel of selectors) {
      for (const el of document.querySelectorAll(sel)) {
        if (!el.querySelector("img, source")) continue;
        if (el.querySelectorAll("img").length > 8) continue;
        candidates.push(el);
      }
    }
    for (const a of document.querySelectorAll('a[href*="/p/"], a[href*="/product/"], a[href*="/store/product/"]')) {
      if (a.querySelector("img")) candidates.push(a);
    }
    return [...new Set(candidates)];
  }

  function collectCurrentPage() {
    let added = 0, updated = 0, found = 0;
    const pageProducts = [];
    const seenUrls = new Set();
    for (const c of getCards()) {
      const p = extractCard(c);
      if (!p || !p.images.length) continue;
      found++;
      if (seenUrls.has(p.url)) continue;
      seenUrls.add(p.url);
      const had = !!collected[p.url];
      const merged = mergeProduct(p);
      if (!had) added++;
      else if (merged.images.length !== (collected[p.url].images || []).length) updated++;
      pageProducts.push(merged);
    }
    return { found, added, updated, total: Object.keys(collected).length, pageProducts };
  }

  function downloadUrl(url, filename) {
    return new Promise((resolve) => {
      if (typeof GM_download === "function") {
        GM_download({ url, name: filename, saveAs: false,
          onload: () => resolve(true), onerror: () => resolve(false), ontimeout: () => resolve(false) });
      } else {
        const a = document.createElement("a");
        a.href = url;
        a.download = filename;
        a.target = "_blank";
        a.rel = "noopener";
        document.body.appendChild(a);
        a.click();
        a.remove();
        resolve(true);
      }
    });
  }

  async function downloadImagesFor(products) {
    let count = 0;
    for (const p of products) {
      p.localImages = p.localImages || [];
      const base = `${slug(p.sku || "")}-${slug(p.name)}`.replace(/^-+/, "").slice(0, 90);
      for (let i = 0; i < (p.images || []).length; i++) {
        const u = p.images[i];
        if (p.localImages.some(x => x.sourceUrl === u && x.file)) continue;
        const ext = (new URL(u).pathname.match(/\.(jpg|jpeg|png|webp|gif|avif)/i) || [,"jpg"])[1].toLowerCase();
        const filename = `finishline-images/${base}-${String(i + 1).padStart(2, "0")}.${ext}`;
        await downloadUrl(u, filename);
        p.localImages.push({ sourceUrl: u, file: filename });
        count++;
        setStatus(`Saved ${count} image(s)...`);
        await new Promise(r => setTimeout(r, 120));
      }
    }
    saveCollected();
    return count;
  }

  function downloadAllImages() {
    return downloadImagesFor(Object.values(collected));
  }

  function exportJson() {
    const data = {
      exportedAt: new Date().toISOString(),
      count: Object.keys(collected).length,
      products: Object.values(collected),
    };
    saveBlob(JSON.stringify(data, null, 2), "application/json",
      `finishline-export-${new Date().toISOString().slice(0, 10)}.json`);
  }

  function csvCell(v) {
    const s = clean(v == null ? "" : v);
    return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  }
  function downloadCsv() {
    const headers = ["Name", "Brand", "Style/SKU", "Color", "Sale Price", "Original Price", "Sizes", "Product URL", "Image URLs", "Local Image Files", "Description"];
    const rows = Object.values(collected).map(p => [
      p.name, p.brand, p.sku, p.color, p.salePrice, p.price,
      (p.sizes || []).join(", "), p.url, (p.images || []).join(" | "),
      (p.localImages || []).map(x => x.file).join(" | "), p.description,
    ]);
    const csv = [headers, ...rows].map(r => r.map(csvCell).join(",")).join("\r\n");
    saveBlob("\uFEFF" + csv, "text/csv;charset=utf-8",
      `finishline-shoes-${new Date().toISOString().slice(0, 10)}.csv`);
  }

  function saveBlob(content, mime, filename) {
    const blob = new Blob([content], { type: mime });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 5000);
  }

  function autoScroll() {
    window.scrollTo(0, document.body.scrollHeight);
    setTimeout(() => {
      const btn = [...document.querySelectorAll("button")].find(b => /load more|show more|view more/i.test(b.textContent || ""));
      if (btn) btn.click();
    }, 400);
  }

  // One-click Save button injected into every product card
  function decorateCards() {
    for (const card of getCards()) {
      if (decorated.has(card)) continue;
      decorated.add(card);
      const btn = document.createElement("button");
      btn.setAttribute(BTN_ATTR, "1");
      btn.textContent = "↓ Save shoe";
      btn.title = "Save this shoe's details and download its images";
      btn.style.cssText = [
        "position:absolute", "top:6px", "right:6px", "z-index:9999",
        "background:#ffde14", "color:#000", "border:1px solid #000", "border-radius:6px",
        "padding:4px 7px", "font:700 11px/1.2 system-ui,sans-serif", "cursor:pointer",
        "box-shadow:0 2px 8px rgba(0,0,0,.3)",
      ].join(";");
      if (getComputedStyle(card).position === "static") card.style.position = "relative";
      btn.addEventListener("click", async (e) => {
        e.preventDefault();
        e.stopPropagation();
        const p = extractCard(card);
        if (!p) { setStatus("Could not read this card."); return; }
        const merged = mergeProduct(p);
        btn.textContent = "Saving...";
        const n = await downloadImagesFor([merged]);
        btn.textContent = "✓ Saved";
        setStatus(`Saved ${merged.name} + ${n} image(s). Total ${Object.keys(collected).length}`);
      });
      card.appendChild(btn);
    }
  }

  function buildPanel() {
    if (document.getElementById(PANEL_ID)) return;
    const panel = document.createElement("div");
    panel.id = PANEL_ID;
    panel.style.cssText = [
      "position:fixed", "right:12px", "bottom:12px", "z-index:2147483647",
      "background:#111", "color:#fff", "border:1px solid #444", "border-radius:10px",
      "padding:10px", "width:255px", "font:13px/1.4 system-ui,sans-serif",
      "box-shadow:0 8px 30px rgba(0,0,0,.4)",
    ].join(";");
    panel.innerHTML = `
      <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:6px">
        <strong>Sneakwise export</strong>
        <button id="sneakwise-close" style="background:none;border:none;color:#aaa;cursor:pointer;font-size:16px">×</button>
      </div>
      <div id="sneakwise-status" style="color:#ffde14;margin-bottom:8px;font-size:12px">${Object.keys(collected).length} saved so far</div>
      <button id="sw-all" style="width:100%;margin-bottom:6px;padding:7px;border:0;border-radius:6px;background:#ffde14;color:#000;font-weight:700;cursor:pointer">Collect + download page</button>
      <button id="sw-collect" style="width:100%;margin-bottom:6px;padding:6px;border:1px solid #555;border-radius:6px;background:#222;color:#fff;cursor:pointer">Collect details only</button>
      <button id="sw-images" style="width:100%;margin-bottom:6px;padding:6px;border:1px solid #555;border-radius:6px;background:#222;color:#fff;cursor:pointer">Download all saved images</button>
      <button id="sw-scroll" style="width:100%;margin-bottom:6px;padding:6px;border:1px solid #555;border-radius:6px;background:#222;color:#fff;cursor:pointer">Scroll / load more</button>
      <button id="sw-json" style="width:100%;margin-bottom:6px;padding:6px;border:1px solid #555;border-radius:6px;background:#222;color:#fff;cursor:pointer">Export data (.json)</button>
      <button id="sw-csv" style="width:100%;padding:6px;border:1px solid #555;border-radius:6px;background:#222;color:#fff;cursor:pointer">Download CSV</button>
      <div style="margin-top:6px;color:#999;font-size:11px">Or click "↓ Save shoe" on any card. Allow multiple downloads when Chrome asks.</div>
    `;
    document.body.appendChild(panel);

    panel.querySelector("#sneakwise-close").onclick = () => panel.remove();
    panel.querySelector("#sw-all").onclick = async () => {
      const r = collectCurrentPage();
      setStatus(`Found ${r.found} shoes; downloading images...`);
      const n = await downloadImagesFor(r.pageProducts);
      setStatus(`Done: ${r.found} shoes, ${n} image(s). Total ${r.total}.`);
    };
    panel.querySelector("#sw-collect").onclick = () => {
      const r = collectCurrentPage();
      setStatus(`Found ${r.found} (+${r.added} new). Total ${r.total}.`);
    };
    panel.querySelector("#sw-images").onclick = async () => {
      const n = await downloadAllImages();
      setStatus(`Done: ${n} image(s) downloaded.`);
    };
    panel.querySelector("#sw-scroll").onclick = autoScroll;
    panel.querySelector("#sw-json").onclick = exportJson;
    panel.querySelector("#sw-csv").onclick = downloadCsv;
  }

  buildPanel();
  decorateCards();
  new MutationObserver(() => decorateCards()).observe(document.body, { childList: true, subtree: true });
})();
