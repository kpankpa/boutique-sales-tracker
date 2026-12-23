# Sneakwise POS

Till, stock and customer tracker for **Sneakwise**, a sneaker boutique in Ghana. It covers the browser installer, staff authentication, a fast point-of-sale screen, a small CRM, owner reporting, and a public storefront with cart, wishlist and Paystack online checkout. Owner WhatsApp/SMS alerts (Termii), owner email alerts and paid-order customer receipts (Resend) are best-effort; the database records every event in `notification_outbox`.

## Current phase

Phases 1-4, 6-7 and 10-12 of `DEVELOPMENT_PLAN.md` are implemented. The current storefront pass adds Paystack online payments, paid-order fulfilment and privacy-safe analytics:

- Browser installer at `/staff/install`
- Admin and cashier authentication with role and branch scoping
- Product catalogue focused only on sneaker pairs and slides with EU sizes; legacy apparel/accessory seeds are removed from both staff and shop views
- Fast sale entry with size selection per pair/style
- Dexie-backed offline outbox with replay-safe client references
- Stock conflicts surfaced in the POS with adjust, retry and void actions
- Stock tracking per branch and size, with opening stock, adjustments and reorder alerts
- Customer records with consent timestamp and credit fields
- Daily branch summary, low stock, audit log and notification outbox
- Public storefront at `/shop` with filters, product cards, wishlist and cart
- Quick-view drawer and a dedicated `/shop/product/[id]` page with size selection, size guide, safety notes and recommended pairs
- Secure Paystack checkout with server-side price/stock validation, signed webhook verification and a return page at `/shop/order/[reference]`
- Paid online orders automatically create a real sale, reduce branch stock and appear in Admin → Online orders and Sales with a receipt barcode
- Delivery options carry configurable fees; online fulfilment is tied to a chosen branch
- Privacy-safe storefront counters with an Admin → Insights tab and a `/staff/sop` fulfilment guide
- Admin → Shop settings for support WhatsApp number, delivery fees, fulfilment branch and online payment status

Checkout collects payment through Paystack and records the paid order automatically. WhatsApp remains a support/contact channel. Owner alerts go out over Termii and/or Resend email, and paid online orders email a receipt to the customer through Resend. GRA E-VAT is not implemented yet.

### Email setup (Resend)

1. Verify your sending domain in Resend and create an API key.
2. Set `RESEND_API_KEY` and `RESEND_FROM_EMAIL` (a verified sender such as `Sneakwise <orders@yourdomain.com>`).
3. For owner email alerts, also set `OWNER_NOTIFY_EMAIL` and `OWNER_NOTIFY_CHANNEL=email` (or `all` to send both Termii and email).
4. In **Admin → Shop settings**, confirm the Resend status and use **Send test email** to verify delivery.

Customer receipts are sent automatically once a Paystack order is verified/fulfilled, with a tracking link when `APP_URL` is set. Email failures never block sales or order fulfilment.

## Stack

- Next.js 16 App Router, React 19
- Dual-driver data layer: SQLite locally, hosted PostgreSQL (Neon) on Vercel; libSQL/Turso still supported
- Server-side signed-cookie sessions
- Vanilla CSS design system defined in `UI_UX_GUIDE.md`
- Dexie for durable IndexedDB queueing of offline sales
- Service worker for app-shell caching; `src/app/manifest.json` for home-screen installation

## Architecture

The project follows MVVM:

```
src/
  app/                 Views as routes + thin API handlers
  models/              Database, security, repositories, services
    repositories/      All SQL lives here
    services/          Business rules (installer, auth, sales, admin, reports)
  viewmodels/          Client hooks: useSession, useInstaller, usePos, useAdmin
    offline/           Dexie outbox: durable queue and sync state transitions
    storefront/        Cart/wishlist storage, cart math and support links
  views/               Presentational components and screens
    components/        Reusable UI kit
    storefront/        Public shop provider, header and product cards
```

Rules:

- Models never import React.
- Views never contain SQL or fetch logic.
- Viewmodels call `/api/*` and expose state and actions to views.
- API route handlers parse requests and delegate to model services.

## Run locally

```bash
npm install
cp .env.example .env.local
npm run dev
```

Open `http://localhost:3000`. The app redirects to `/staff/install`. After installation it opens the public storefront at `/shop`. Staff sign in at `/staff` and land on `/staff/pos` or `/staff/admin`. The old `/install`, `/login`, `/pos` and `/admin` URLs redirect to the staff area.

Development defaults to `DATABASE_URL=file:data/pos.db`. The `data` folder is created automatically.

## First-time setup

1. Open `/staff/install`.
2. Prepare the database.
3. Enter company name and one or more branches.
4. Create the admin account.
5. Optionally load sample products and customers.
6. Finish. The installer locks itself.

Sign in as the admin, then create cashiers under **Admin → Staff**. Cashiers can sign in with a 4-6 digit PIN.

## Offline sales and stock conflicts

When the browser is offline, a sale is written to a Dexie table in IndexedDB. not to `localStorage`. Each record keeps its own `clientRef`, status and conflict details, so a crash or refresh cannot lose it. A single-flight sync runs on startup, on the `online` event, and when **Sync now** is tapped. A record left in `syncing` by a closed tab is reset to `pending` on the next load.

The server treats `clientRef` as an idempotency key: a retry returns the original receipt instead of creating a second sale. Stock is checked inside the same transaction that writes the sale, so stock can never go negative.

If stock moved after the sale was queued, the server returns `400` with `INSUFFICIENT_STOCK` and the item details. The sale stays in the outbox with status `conflict` and appears in the POS. The cashier or admin can:

- **Add stock**. a positive adjustment for that branch, then **Retry sale**. Cashiers may only add stock in their own branch; reducing stock is admin-only.
- **Retry sale**. resends the same `clientRef`; a successful record leaves the outbox.
- **Void sale**. removes the unsynced sale from the device.

Admins also have **Admin → Stock** for deliveries, stock counts and write-offs. Every item/branch row is editable straight from the table: click the pencil in the **On hand** column, type the new quantity (or use the −/+ steppers), then press the check to save or the × to cancel. The app sends the difference as an audited adjustment, so stock can never go negative. A branch filter sits in the card header for busy shops. Every adjustment is written to the audit log.

## Product sizes

Products have a `category` and optional `size`. New installs are sneaker-focused:

- **Sneakers**: EU sizes (36-47), custom allowed.
- **Slides & sandals**: EU sizes (36-47).
- **Sneaker extras / Other**: no size, or custom; kept for POS use and never published to shoppers.

A one-time cleanup removes legacy dresses, bags, belts, old sandals and QA seed items from the admin catalogue along with their stock and sale lines. `GET /api/shop/catalog` publishes only sneakers and slides; "Sneaker extras / Other" stays staff-only.

In Admin → Products, pick a category, enter a style code, select sizes, and save once. The app creates one SKU per size (`STYLE-SIZE`), tracks stock per branch and size, and the POS prompts for size when selling. Opening stock is applied per size.

## Public storefront and online checkout

The storefront lives at `/shop`. It reads `GET /api/shop/catalog`, a public but deliberately narrow projection: active footwear products, safe product galleries, prices, category labels, delivery labels/fees, a size guide and availability at the configured online fulfilment branch. Cost price, barcodes, branch names, staff and customer data are never returned.

Visitors can search, filter by category and size, save favourites, build a bag, and open `/shop/checkout`. The header shows a live bag count, and `/shop/track` lets a customer look up an order with the reference and the email used at checkout.

The catalogue returns one row per sellable size, but the storefront groups the same model into **one card with visual colourway swatches**. Selecting a colour changes the shoe photo, available sizes, price and style code. Each colourway can have up to eight compressed photos; the quick-view drawer and full product page both let shoppers compare colourway photos, choose sizes and inspect the gallery. The product page also includes the size guide, wishlist action and **You may also like** styles from `GET /api/shop/product?id=…`. Availability comes from the configured online fulfilment branch and is checked again at checkout.

Checkout collects the customer name, phone, email (required by Paystack), delivery choice, a delivery address for courier orders and an optional note, then calls `POST /api/shop/checkout`. The server re-checks every SKU and quantity against live stock in the fulfilment branch, validates the address, locks the line prices into `online_order_lines`, adds the configured delivery fee and asks Paystack to initialise a transaction. The shopper is redirected to Paystack and returns to `/shop/order/[reference]`, which verifies the payment with Paystack, refreshes while a payment is still confirming, and shows the receipt, delivery address and a tracking link.

The shopper returns to `/shop/order/[reference]`, where the server verifies the payment with Paystack before fulfilment. A signed webhook is also verified against the raw request body. Configure `PAYSTACK_WEBHOOK_SIGNING_SECRET` in Paystack API settings and keep legacy secret-key signature verification active during dashboard rollout. Both paths verify the transaction reference, exact amount and currency, then use the unique `sales.client_ref` to prevent duplicate sales. Pending Mobile Money confirmations stay pending and the return page checks again. A successful payment records one sale, reduces fulfilment-branch stock and appears in Admin online orders and sales.

If stock disappears after payment, the order stays **paid** with a `fulfilment_error` instead of failing the charge. Staff fix stock and press **Retry fulfilment** in Admin → Online orders; the retry never charges again and still creates exactly one sale.

Admin → Online orders includes status filters, search and a **Details** panel with the customer phone/email, delivery address, note, exact line items, payment reference, receipt and fulfilment error. Public checkout, analytics events and order lookup are rate-limited per client IP as a safety net against scripted floods.

### Paystack configuration

Set these server-side environment variables (see `.env.example`):

```bash
PAYSTACK_SECRET_KEY=sk_test_...
# Optional timestamped webhook signing secret from Paystack API configuration
PAYSTACK_WEBHOOK_SIGNING_SECRET=whsec_...
# Optional; defaults to https://api.paystack.co
PAYSTACK_BASE_URL=
# Optional public domain for the return page; defaults to the request origin
APP_URL=https://your-shop.example.com
```

Add `https://your-shop.example.com/api/shop/paystack/webhook` as the webhook URL in the Paystack dashboard. The secret key is used only on the server; Admin exposes just whether payments are connected and whether the key is test or live. Online checkout stays disabled until a key is present. Admin → Shop settings also has a switch to pause online payments, a **Delivery options** box in `Label | Fee` format, and a **Fulfilment branch** selector.

Privacy-safe counters are sent to `POST /api/shop/events` with an anonymous browser session key and allow-listed metadata such as SKU, size, quantity, source and order value. Names, phone numbers, emails, addresses, notes, payment data, IP addresses and user agents are never sent or stored. Admin → **Insights** shows counts, sessions and top products. Staff follow `/staff/sop` to pick, pack and hand over paid orders.


## Barcode scanning

The shop is barcode-first. Every product can carry the manufacturer barcode printed on its shoe box (EAN-13, UPC-A, EAN-8, Code 128, or any 3-64 character code of letters, digits, dashes, dots or underscores). Barcodes are unique across the catalogue; item codes (SKUs) still work everywhere as a fallback.

**Hardware scanners (USB/Bluetooth keyboard-wedge):** plug the scanner in and scan anywhere on the POS screen. no setup needed. The app detects the fast keystroke burst (≥4 characters within 1.5 s, terminated by Enter/Tab) and adds the item to the cart, even when no input is focused. Scanning into a focused text field fills that field instead. The same works in Admin for assigning barcodes.

**Camera scanning:** tap **Scan with camera** on the POS (or **Scan** next to a barcode field in Admin). The modal uses the browser's native `BarcodeDetector` when available and falls back to a lazy-loaded ZXing decoder (EAN/UPC, Code 128/39/93, ITF, Codabar). QR codes are intentionally not read. It supports the torch on capable phones, beeps and flashes on each hit, ignores repeat reads of the same code for 2.5 s, and offers manual entry when the camera is unavailable or the barcode is damaged. Camera access requires HTTPS or `localhost`.

**Scanning flow:** a scan resolves barcode first, then SKU. A UPC-A scanned as a 13-digit EAN-13 with a leading zero still matches the stored 12-digit form, so the same box always finds its pair. The POS matches its locally loaded catalogue first, so scanning keeps working offline; when online it also asks `GET /api/lookup?code=` for items added since the page loaded. Scanning an out-of-stock item is blocked with a clear message.

**Product labels:** Admin → Products → **Label** prints a shelf tag using the manufacturer barcode when one is saved. Valid EAN-13/UPC-A/EAN-8 values print in their native symbology; everything else uses Code 128. If no manufacturer barcode is on file, the tag falls back to a Code 128 barcode of the item code, so the label can still be scanned at the till. **Print label sheet** prints one label per product using the current search filter, laid out for A4.

**Scan-to-fill ( Admin → Products ):** the **Scan** button next to Barcode accepts both camera and keyboard-wedge scanners. If the code belongs to an existing item, the form switches to **Edit product** with every field prefilled, so you can restock or correct details immediately. A barcode with no match fills the barcode field so a new product can be saved against the box code. The **Fill** button does the same lookup for a code you typed. Duplicate barcodes are rejected with the SKU that already owns them.

**Missing, duplicate or damaged barcodes:** missing manufacturer barcodes use the internal Code 128 SKU fallback on labels. Duplicate barcodes are blocked by both the app and a unique database index. For a damaged barcode, type the number printed underneath it into the POS field or the scanner modal's manual entry; the same barcode-first lookup applies.

**Payment transaction IDs:** choosing **Mobile money** or **Card** reveals a **Transaction ID** field. Enter the reference from the MoMo confirmation message or the card terminal approval code. the sale cannot be completed without it, including when queued offline. The reference is saved on the sale, shown on the printed receipt, and appears in Admin → Sales, where you can also search by it. Cash and credit sales do not store a transaction ID.

**Receipts:** completing a sale opens a printable receipt with a Code 128 barcode of the receipt number. Tap any receipt number in POS or Admin → Sales (or **Scan receipt** with the camera) to reopen it. Receipt lookup is branch-scoped for cashiers. Printing uses the browser print dialog; only the receipt/label area prints.

## Product photos

Admin → Products has a **Choose photo** picker in the add form and in each row's **Edit** mode. Images are resized to at most 900px and compressed to JPEG in the browser before being saved, so photos stay small even when uploaded from a phone. POS product cards and the Admin table show thumbnails; removing a photo is a click away.

When S3 is configured, the server issues a short-lived presigned PUT URL and the browser uploads straight to the bucket; the stored value is a public HTTPS URL. Without S3 (the default for local development), the compressed image is stored inline as a data URL on the product. no external service required. Both stores are accepted by the API, so switching to S3 later does not break existing products.

For S3, create a bucket with public object reads (or point `S3_PUBLIC_BASE_URL` at your CDN) and add a CORS rule allowing `PUT` from your app's origin, e.g.:

```json
[{ "AllowedOrigins": ["https://your-app.vercel.app", "http://localhost:3000"], "AllowedMethods": ["PUT"], "AllowedHeaders": ["content-type"] }]
```

Keep write credentials server-side; the browser only ever receives the presigned URL.

Neon Storage is supported through the same interface: set `AWS_ENDPOINT_URL_S3` to your Neon Storage endpoint and `S3_BUCKET` to the bucket name (`sales-bin` in this project). The app switches to path-style object URLs (`https://<endpoint>/<bucket>/<key>`) and derives the public URL automatically; virtual-hosted URLs are not used. Neon Storage's CORS already allows `PUT` with `content-type` from any origin.

## Push local data to Neon

After installing and preparing data locally, copy the SQLite database into the Neon PostgreSQL database with:

```bash
npm run migrate:neon
```

The script reads `DATABASE_URL` from `.env.production.local` (or the process environment), creates the schema, replaces the hosted tables with the local rows (preserving IDs and repairing sequences), then verifies that all table counts match. It refuses to run when the local database is not installed. This **overwrites** the Neon database, so take a backup first.

## Environment variables

| Variable | Purpose |
|---|---|
| `DATABASE_URL` | `file:data/pos.db` locally, `postgresql://…` (Neon) on Vercel |
| `DATABASE_AUTH_TOKEN` | Turso token only; leave empty for SQLite and PostgreSQL |
| `SESSION_SECRET` | Long random string used to sign session cookies |
| `LOGIN_MAX_ATTEMPTS` | Failed sign-ins before a 15-minute lockout (default 5) |
| `AUDIT_RETENTION_DAYS` | Days of audit history to keep (minimum 30, default 365) |
| `AWS_ENDPOINT_URL_S3` | Optional S3-compatible endpoint (e.g. Neon Storage). Enables path-style `https://<endpoint>/<bucket>/<key>` URLs |
| `AWS_REGION` | S3 bucket region; needed together with the three variables below to enable direct uploads |
| `AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY` | S3 write credentials, used only on the server to sign uploads |
| `S3_BUCKET` | Bucket name for product photos (`sales-bin` on Neon Storage) |
| `S3_PUBLIC_BASE_URL` | Optional public base URL (e.g. CloudFront) instead of the derived endpoint/bucket URL |

Never commit `.env.local` or `.env.production.local` (both are gitignored). The Neon connection string and `SESSION_SECRET` live only in those files or in Vercel's environment settings.

## Security and backups

- Sessions are signed with `SESSION_SECRET` and expire after eight hours. The POS shows a warning in the last five minutes.
- Failed sign-ins are counted per IP and username in the `login_attempts` table. Five failures in 15 minutes lock that pair for 15 minutes. Because the counter is in the database, it works across serverless instances.
- Cashiers may only add stock in their own branch. Only admins can reduce stock, manage staff and branches, or export customer records.
- Unexpected API errors are logged on the server and returned as a generic message in production.

### Back up

Local SQLite:

```bash
npm run backup
npm run verify:backup -- backups/<file>.db
```

`npm run backup` uses `VACUUM INTO`, so the copy is consistent even while the app is running. Backups are ignored by git. Schedule it with cron or Task Scheduler and keep at least seven daily copies off the machine.

Hosted PostgreSQL (Neon): Neon keeps automatic point-in-time backups and lets you restore from the dashboard (Branches → Restore). For an extra logical copy:

```bash
pg_dump "<DATABASE_URL>" > backups/pos-$(date +%F).sql
```

Legacy hosted libSQL, using the Turso CLI:

```bash
turso db shell <database-name> .dump > backups/pos-$(date +%F).sql
```

### Retain audit history

```bash
npm run prune:audit
```

This removes audit rows older than `AUDIT_RETENTION_DAYS` (365 days by default, 30-day minimum). Run it monthly from cron, Task Scheduler or CI. For a hosted database, set `DATABASE_URL` (and `DATABASE_AUTH_TOKEN` for Turso) in that runner. The scripts work with SQLite and PostgreSQL. Take a backup first, and keep at least 30 days of history for incident review.

### Restore

Stop the app, copy the backup over `data/pos.db`, start the app, sign in and confirm sales and stock counts. A restore drill was completed on 23 November 2026: `PRAGMA integrity_check` returned `ok` and all table counts matched the live database.

## Deploy to Vercel

1. Create a Neon PostgreSQL project and copy the pooled connection string (`…-pooler.…neon.tech/neondb?sslmode=require`).
2. Create a Vercel project from this repository.
3. Add `DATABASE_URL` (the Neon string) and a long random `SESSION_SECRET`. For product photos also add `AWS_ENDPOINT_URL_S3`, `AWS_REGION`, `AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY` and `S3_BUCKET=sales-bin` (plus optional `S3_PUBLIC_BASE_URL`). For live payments, add `PAYSTACK_SECRET_KEY` (the live `sk_live_...` key), `PAYSTACK_WEBHOOK_SIGNING_SECRET` (the live `whsec_...` signing secret) and `APP_URL` (your public `https://` domain) to the Vercel Production environment. Redeploy after adding or changing them. `PAYSTACK_BASE_URL` can stay unset; the app uses Paystack's production API by default. This app redirects customers to Paystack-hosted checkout, so it does not need a public key. Optionally add `LOGIN_MAX_ATTEMPTS` and `AUDIT_RETENTION_DAYS`. No `DATABASE_AUTH_TOKEN` is needed for Neon.
4. Deploy and open `/staff/install`.
5. Add `https://<your-domain>/api/shop/paystack/webhook` as the webhook URL in the Paystack dashboard.
6. Smoke test: install → sign in → add product → record sale → view daily summary → complete one test online checkout.
7. Use Neon's dashboard restore for recovery; schedule `npm run prune:audit` from a machine or CI job that has the same database variables.

`vercel.json` adds baseline security headers.

## Main API routes

| Method | Route | Purpose |
|---|---|---|
| GET | `/api/status` | Install state and database label |
| POST | `/api/install` | `prepare` or `finish` |
| POST | `/api/auth/login` | Password or PIN sign-in |
| POST | `/api/auth/logout` | End session |
| GET | `/api/auth/me` | Current user |
| GET | `/api/shop/catalog` | Public storefront catalogue and shop config |
| GET | `/api/shop/product?id=` | Public product detail, variants and recommendations |
| POST | `/api/shop/checkout` | Validate stock/prices and start a Paystack transaction |
| GET | `/api/shop/checkout/verify?reference=` | Verify a payment and fulfil the order |
| POST | `/api/shop/paystack/webhook` | Signed Paystack webhook (HMAC-SHA512) |
| POST | `/api/shop/order/lookup` | Public order tracking by reference + checkout email |
| POST | `/api/shop/events` | Privacy-safe storefront analytics |
| GET | `/api/shop/orders` | Online orders (admin) |
| GET | `/api/shop/orders/detail?reference=` | Full online order detail (admin) |
| POST | `/api/shop/orders/fulfil` | Retry fulfilment of a paid order (admin) |
| GET | `/api/shop/analytics?days=` | Storefront counters (admin) |
| GET | `/api/settings` | Shop settings (admin) |
| POST | `/api/settings/update` | Update company name, support number, delivery fees, online payments and fulfilment branch (admin) |
| GET | `/api/meta` | Branches visible to the user |
| GET/POST | `/api/products` | Catalogue; POST accepts `category`, `size` or `sizes[]` + `baseSku` for variants, and optional `barcode` |
| GET | `/api/lookup?code=` | Resolve a scanned barcode or SKU to a product |
| GET/POST | `/api/customers` | Small CRM |
| GET | `/api/customers/export` | Export customer records (admin) |
| POST | `/api/customers/deactivate` | Deactivate a customer without losing sale history (admin) |
| GET/POST | `/api/sales` | Sales history and sale capture |
| GET | `/api/sales/receipt?no=` | Full receipt with lines, branch-scoped |
| GET | `/api/reports/daily` | Branch summary |
| GET | `/api/stock/low` | Low-stock list |
| GET | `/api/stock` | Stock on hand (admin) |
| POST | `/api/stock` | Adjust stock; admin may reduce, cashier may only add in their branch |
| GET/POST | `/api/users` | Staff management (admin) |
| GET/POST | `/api/branches` | Branch management |
| GET | `/api/outbox` | Pending notification events |
| GET | `/api/audit` | Audit log |

## Data protection note

Customer phone numbers are personal data under Ghana's Data Protection Act, 2012 (Act 843). The customer form records a consent timestamp. Keep the data minimal, provide export/delete on request, and register the business with the Data Protection Commission before real customer data is loaded at scale.

## Quality checks

```bash
npm run build
npm audit
npm run backup
npm run verify:backup -- backups/<file>.db
```

A full smoke test is documented in `DEVELOPMENT_PLAN.md` phase 7.
