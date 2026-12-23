import { NextResponse } from 'next/server';
import { ensureSchema, withTransaction } from '../../../models/database';
import { AppError } from '../../../models/errors';
import { getSetting, isInstalled } from '../../../models/repositories/settings';
import { listBranches } from '../../../models/repositories/branches';
import { listCategories } from '../../../models/repositories/categories';
import { listProducts } from '../../../models/repositories/products';
import { listCustomers } from '../../../models/repositories/customers';
import { listSales, findSaleByReceipt } from '../../../models/repositories/sales';
import { listUsers } from '../../../models/repositories/users';
import { listAudit, listOutboxEvents, listStock, listStockMovements, listStockByStyle, listStockCounts, getStockCountLines, createStockCount, recordStockCountLine, reconcileStockCount } from '../../../models/repositories/activity';
import { exportCustomers } from '../../../models/repositories/customers';
import { signIn, signOut, signedInUser, forgotLogin } from '../../../models/services/authService';
import { checkLoginLock, clearFailedLogins, loginKey, noteFailedLogin } from '../../../models/services/loginGuard';
import { currentSession } from '../../../models/session';
import { installApplication, prepareDatabase } from '../../../models/services/installer';
import {
  createBranch,
  createCategory,
  createCustomer,
  createProduct,
  createUser,
  deactivateCustomer,
  editBranch,
  editCategory,
  editCustomer,
  editProduct,
  editUser
} from '../../../models/services/adminService';
import { recordSale } from '../../../models/services/saleService';
import { lookupCode } from '../../../models/services/lookupService';
import { presignProductImage } from '../../../models/services/uploadService';
import { adjustStockFromInput, batchAdjustStockFromInput } from '../../../models/services/stockService';
import { sendTestEmail } from '../../../models/services/resendService';
import { dailySummary, lowStock } from '../../../models/services/reportService';
import { getShopCatalog, getShopProduct, getShopSettings, updateShopSettings } from '../../../models/services/storeService';
import {
  getShopAnalytics,
  getShopAnalyticsDetails,
  getShopAnalyticsSalesDetails,
  recordShopEvent
} from '../../../models/services/shopAnalyticsService';
import {
  fulfilPaidOrder,
  getAdminOnlineOrderDetail,
  handlePaystackWebhook,
  listAdminOnlineOrders,
  lookupOnlineOrder,
  startOnlineCheckout,
  verifyAndFulfilOnlineOrder
} from '../../../models/services/onlineOrderService';
import { enforceRateLimit } from '../../../models/services/rateLimit';
import { clearShopAccountSession, currentShopAccount, loginShopAccount, registerShopAccount, updateShopAccountProfile } from '../../../models/services/shopAccountService';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

function ok(data = {}) {
  return NextResponse.json(data);
}

function fail(message, status = 400, details = {}, headers = {}) {
  return NextResponse.json({ error: message, ...details }, { status, headers });
}

function requireAdmin(user) {
  return user.role === 'admin' ? null : fail('Admin access is required.', 403);
}

function branchFilter(request, user) {
  const requested = request.nextUrl.searchParams.get('branchId');
  if (user.role === 'cashier') return user.branchId;
  return requested ? Number(requested) : null;
}

async function handle(request, context) {
  const { path = [] } = await context.params;
  const key = path.join('/');
  const method = request.method;
  await ensureSchema();
  const installed = await isInstalled();

  const isStatus = key === 'status' && method === 'GET';
  const isInstall = key === 'install' && method === 'POST';

  if (!installed && !isStatus && !isInstall) {
    return fail('The application has not been installed yet.', 503);
  }
  if (installed && isInstall) {
    return fail('This application has already been installed.', 403);
  }

  try {
    if (key === 'status' && method === 'GET') {
      const databaseUrl = process.env.DATABASE_URL || 'file:data/pos.db';
      const databaseLabel = databaseUrl.startsWith('file:')
        ? 'Local SQLite file'
        : /^postgres(ql)?:\/\//i.test(databaseUrl)
          ? 'Hosted PostgreSQL database'
          : 'Hosted libSQL database';
      return ok({
        installed,
        database: databaseLabel,
        companyName: installed ? await getSetting('company_name') : null
      });
    }

    if (key === 'install' && method === 'POST') {
      const body = await request.json().catch(() => ({}));
      if (body.action === 'prepare') {
        await prepareDatabase();
        return ok({ ready: true });
      }
      if (body.action === 'finish') {
        const result = await installApplication(body);
        return ok(result);
      }
      return fail('Unknown installer action.');
    }

    if (key === 'auth/login' && method === 'POST') {
      const body = await request.json().catch(() => ({}));
      const attemptKey = loginKey(request, body.username);
      const previous = await checkLoginLock(attemptKey);
      try {
        const user = await signIn(body);
        await clearFailedLogins(attemptKey);
        return ok({ user });
      } catch (failure) {
        if (failure instanceof AppError && failure.code === 'INVALID_CREDENTIALS') {
          await noteFailedLogin(attemptKey, previous);
        }
        throw failure;
      }
    }

    if (key === 'auth/logout' && method === 'POST') {
      await signOut();
      return ok();
    }

    if (key === 'auth/forgot' && method === 'POST') {
      const body = await request.json().catch(() => ({}));
      return ok(await forgotLogin(body));
    }

    if (key === 'auth/reset' && method === 'POST') {
      const denied = requireAdmin(user);
      if (denied) return denied;
      const body = await request.json().catch(() => ({}));
      return ok(await resetCredentials({ id: body.id, actorId: user.id }));
    }

    // Public storefront: safe catalogue projection and privacy-safe funnel events.
    if (key === 'shop/catalog' && method === 'GET') return ok(await getShopCatalog());
    if (key === 'shop/product' && method === 'GET') {
      const id = new URL(request.url).searchParams.get('id');
      const detail = await getShopProduct(id);
      return detail ? ok(detail) : fail('Product not found.', 404);
    }
    // Simple customer account (optional). Guest checkout remains available.
    if (key === 'shop/account/me' && method === 'GET') {
      return ok({ account: await currentShopAccount() });
    }
    if (key === 'shop/account/register' && method === 'POST') {
      enforceRateLimit(request, 'shop:account-register', { limit: 10, windowMs: 10 * 60 * 1000 });
      const body = await request.json().catch(() => ({}));
      const account = await registerShopAccount(body);
      return ok({ account });
    }
    if (key === 'shop/account/login' && method === 'POST') {
      enforceRateLimit(request, 'shop:account-login', { limit: 20, windowMs: 10 * 60 * 1000 });
      const body = await request.json().catch(() => ({}));
      const account = await loginShopAccount(body);
      return ok({ account });
    }
    if (key === 'shop/account/logout' && method === 'POST') {
      await clearShopAccountSession();
      return ok({ ok: true });
    }
    if (key === 'shop/account/profile' && method === 'POST') {
      enforceRateLimit(request, 'shop:account-profile', { limit: 30, windowMs: 10 * 60 * 1000 });
      const body = await request.json().catch(() => ({}));
      const account = await updateShopAccountProfile(body);
      return ok({ account });
    }

    if (key === 'shop/events' && method === 'POST') {
      enforceRateLimit(request, 'shop-events', { limit: 120, windowMs: 60 * 1000 });
      const body = await request.json().catch(() => ({}));
      return ok(await recordShopEvent(body));
    }
    if (key === 'shop/order/lookup' && method === 'POST') {
      enforceRateLimit(request, 'shop-lookup', { limit: 30, windowMs: 10 * 60 * 1000 });
      const body = await request.json().catch(() => ({}));
      return ok(await lookupOnlineOrder(body.reference, body.email));
    }
    if (key === 'shop/checkout' && method === 'POST') {
      enforceRateLimit(request, 'shop-checkout', { limit: 40, windowMs: 10 * 60 * 1000 });
      const body = await request.json().catch(() => ({}));
      const configured = String(process.env.APP_URL || '').trim();
      const origin = configured ? configured.replace(/\/+$/, '') : new URL(request.url).origin;
      return ok(await startOnlineCheckout(body, origin));
    }
    if (key === 'shop/checkout/verify' && method === 'GET') {
      enforceRateLimit(request, 'shop-checkout-verify', { limit: 30, windowMs: 10 * 60 * 1000 });
      const reference = new URL(request.url).searchParams.get('reference') || '';
      return ok(await verifyAndFulfilOnlineOrder(reference));
    }
    // Paystack signs the raw request body, so read it as text before any JSON
    // parsing and verify the HMAC-SHA512 signature server-side.
    if (key === 'shop/paystack/webhook' && method === 'POST') {
      const raw = await request.text();
      return ok(await handlePaystackWebhook(raw, {
        paystackSignature: request.headers.get('paystack-signature'),
        legacySignature: request.headers.get('x-paystack-signature')
      }));
    }

    const user = await signedInUser();
    if (!user) return fail('Please sign in.', 401);

    if (key === 'auth/me' && method === 'GET') {
      const session = await currentSession();
      return ok({ user, expiresAt: session?.expiresAt ?? null });
    }

    if (key === 'settings' && method === 'GET') {
      const denied = requireAdmin(user);
      if (denied) return denied;
      return ok(await getShopSettings());
    }
    if (key === 'settings/update' && method === 'POST') {
      const denied = requireAdmin(user);
      if (denied) return denied;
      const body = await request.json().catch(() => ({}));
      return ok(await updateShopSettings(user, body));
    }

    if (key === 'meta' && method === 'GET') {
      const branches = await listBranches();
      const visible = user.role === 'cashier'
        ? branches.filter((branch) => branch.id === user.branchId)
        : branches;
      return ok({ branches: visible, companyName: await getSetting('company_name') });
    }

    if (key === 'categories' && method === 'GET') return ok(await listCategories());
    if (key === 'categories' && method === 'POST') {
      const denied = requireAdmin(user);
      if (denied) return denied;
      const body = await request.json().catch(() => ({}));
      return ok(await createCategory(body));
    }
    if (key === 'categories/update' && method === 'POST') {
      const denied = requireAdmin(user);
      if (denied) return denied;
      const body = await request.json().catch(() => ({}));
      return ok(await editCategory(body));
    }

    if (key === 'products' && method === 'GET') return ok(await listProducts());
    if (key === 'products/import' && method === 'POST') {
      const denied = requireAdmin(user);
      if (denied) return denied;
      const body = await request.json().catch(() => ({}));
      const items = Array.isArray(body.products) ? body.products : [];
      if (!items.length || items.length > 50) return fail('Import between 1 and 50 styles at a time.');
      const results = [];
      for (const item of items) {
        try {
          results.push({ styleCode: item.baseSku || item.sku || item.name, ok: true, result: await createProduct({ ...item, catalogOnly: true }, user.id) });
        } catch (failure) {
          results.push({ styleCode: item.baseSku || item.sku || item.name, ok: false, error: failure.message || 'Could not import this style.' });
        }
      }
      return ok({ results, imported: results.filter((row) => row.ok).length, failed: results.filter((row) => !row.ok).length });
    }
    if (key === 'lookup' && method === 'GET') {
      const code = request.nextUrl.searchParams.get('code') || '';
      return ok(await lookupCode(code));
    }
    if (key === 'uploads/presign' && method === 'POST') {
      const denied = requireAdmin(user);
      if (denied) return denied;
      const body = await request.json().catch(() => ({}));
      return ok(await presignProductImage(body));
    }
    if (key === 'products' && method === 'POST') {
      const denied = requireAdmin(user);
      if (denied) return denied;
      const body = await request.json().catch(() => ({}));
      return ok(await createProduct(body, user.id));
    }
    if (key === 'products/update' && method === 'POST') {
      const denied = requireAdmin(user);
      if (denied) return denied;
      const body = await request.json().catch(() => ({}));
      return ok(await editProduct(body, user.id));
    }

    if (key === 'customers' && method === 'GET') {
      const search = request.nextUrl.searchParams.get('q') || '';
      return ok(await listCustomers(search));
    }
    if (key === 'customers' && method === 'POST') {
      const body = await request.json().catch(() => ({}));
      return ok({ id: await createCustomer(body) });
    }
    if (key === 'customers/export' && method === 'GET') {
      const denied = requireAdmin(user);
      if (denied) return denied;
      return ok(await exportCustomers());
    }
    if (key === 'customers/update' && method === 'POST') {
      const denied = requireAdmin(user);
      if (denied) return denied;
      const body = await request.json().catch(() => ({}));
      return ok(await editCustomer(body));
    }
    if (key === 'customers/deactivate' && method === 'POST') {
      const denied = requireAdmin(user);
      if (denied) return denied;
      const body = await request.json().catch(() => ({}));
      return ok(await deactivateCustomer(user, body));
    }

    if (key === 'sales' && method === 'GET') {
      const limit = Number(request.nextUrl.searchParams.get('limit')) || 100;
      return ok(await listSales({ branchId: branchFilter(request, user), limit }));
    }
    if (key === 'sales' && method === 'POST') {
      const body = await request.json().catch(() => ({}));
      return ok(await recordSale(user, body));
    }
    if (key === 'sales/receipt' && method === 'GET') {
      const receiptNo = String(request.nextUrl.searchParams.get('no') || '').trim().toUpperCase();
      if (!receiptNo) return fail('Provide a receipt number.');
      const sale = await findSaleByReceipt(receiptNo, branchFilter(request, user));
      if (!sale) return fail('Receipt not found.', 404);
      return ok(sale);
    }

    if (key === 'reports/export' && method === 'GET') {
      const denied = requireAdmin(user);
      if (denied) return denied;
      const type = String(request.nextUrl.searchParams.get('type') || 'sales').toLowerCase();
      const days = Math.max(1, Math.min(365, Number(request.nextUrl.searchParams.get('days') || 30)));
      if (type === 'customers') {
        const rows = await exportCustomers();
        return ok({ type, rows });
      }
      if (type === 'stock') {
        const rows = await listStock();
        return ok({ type, rows });
      }
      if (type === 'online-orders') {
        const rows = await listAdminOnlineOrders({ limit: 500 });
        return ok({ type, rows });
      }
      // sales
      const rows = await listSales({ limit: 1000, days });
      return ok({ type, days, rows });
    }

    if (key === 'reports/daily' && method === 'GET') {
      return ok(await dailySummary(branchFilter(request, user)));
    }

    if (key === 'stock/low' && method === 'GET') {
      const denied = requireAdmin(user);
      if (denied) return denied;
      return ok(await lowStock());
    }

    if (key === 'stock' && method === 'GET') {
      const branchId = user.role === 'cashier'
        ? user.branchId
        : Number(request.nextUrl.searchParams.get('branchId')) || null;
      return ok(await listStock({ branchId }));
    }
    if (key === 'stock' && method === 'POST') {
      const body = await request.json().catch(() => ({}));
      return ok(await adjustStockFromInput(user, body));
    }
    if (key === 'stock/batch' && method === 'POST') {
      const body = await request.json().catch(() => ({}));
      return ok(await batchAdjustStockFromInput(user, body));
    }
    if (key === 'stock/movements' && method === 'GET') {
      const denied = requireAdmin(user);
      if (denied) return denied;
      const branchId = user.role === 'cashier'
        ? user.branchId
        : Number(request.nextUrl.searchParams.get('branchId')) || null;
      const productId = request.nextUrl.searchParams.get('productId');
      const reason = request.nextUrl.searchParams.get('reason') || null;
      const limit = Number(request.nextUrl.searchParams.get('limit')) || 100;
      return ok(await listStockMovements({ branchId, productId: productId ? Number(productId) : null, limit, reason }));
    }
    if (key === 'stock/by-style' && method === 'GET') {
      const denied = requireAdmin(user);
      if (denied) return denied;
      const branchId = user.role === 'cashier'
        ? user.branchId
        : Number(request.nextUrl.searchParams.get('branchId')) || null;
      return ok(await listStockByStyle(branchId));
    }
    if (key === 'stock/counts' && method === 'GET') {
      const denied = requireAdmin(user);
      if (denied) return denied;
      const branchId = user.role === 'cashier'
        ? user.branchId
        : Number(request.nextUrl.searchParams.get('branchId')) || null;
      return ok(await listStockCounts(branchId));
    }
    if (key === 'stock/counts' && method === 'POST') {
      const denied = requireAdmin(user);
      if (denied) return denied;
      const body = await request.json().catch(() => ({}));
      const branchId = Number(body.branchId);
      if (!Number.isInteger(branchId) || branchId <= 0) throw new AppError('Choose a branch.');
      const countId = await withTransaction((tx) => createStockCount(branchId, user.id, body.note || null, tx));
      return ok({ id: countId, branchId, status: 'open' });
    }
    if (key === 'stock/counts/line' && method === 'POST') {
      const denied = requireAdmin(user);
      if (denied) return denied;
      const body = await request.json().catch(() => ({}));
      const countId = Number(body.countId);
      const productId = Number(body.productId);
      const countedQty = Number(body.countedQty);
      if (!Number.isInteger(countId) || countId <= 0 || !Number.isInteger(productId) || productId <= 0 || !Number.isFinite(countedQty) || countedQty < 0) {
        throw new AppError('Provide a count, product, and a non-negative counted quantity.');
      }
      const line = await withTransaction((tx) => recordStockCountLine(countId, productId, countedQty, tx));
      return ok(line);
    }
    if (key === 'stock/counts/reconcile' && method === 'POST') {
      const denied = requireAdmin(user);
      if (denied) return denied;
      const body = await request.json().catch(() => ({}));
      const countId = Number(body.countId);
      if (!Number.isInteger(countId) || countId <= 0) throw new AppError('Provide a count id.');
      const result = await withTransaction((tx) => reconcileStockCount(countId, user.id, tx));
      return ok({ ok: true, ...result });
    }
    if (key === 'stock/counts/lines' && method === 'GET') {
      const denied = requireAdmin(user);
      if (denied) return denied;
      const countId = Number(request.nextUrl.searchParams.get('countId'));
      if (!countId) throw new AppError('Provide a count id.');
      return ok(await getStockCountLines(countId));
    }

    if (key === 'users' && method === 'GET') {
      const denied = requireAdmin(user);
      if (denied) return denied;
      return ok(await listUsers());
    }
    if (key === 'users' && method === 'POST') {
      const denied = requireAdmin(user);
      if (denied) return denied;
      const body = await request.json().catch(() => ({}));
      return ok({ id: await createUser(body) });
    }
    if (key === 'users/update' && method === 'POST') {
      const denied = requireAdmin(user);
      if (denied) return denied;
      const body = await request.json().catch(() => ({}));
      return ok(await editUser(body));
    }

    if (key === 'branches' && method === 'GET') return ok(await listBranches());
    if (key === 'branches' && method === 'POST') {
      const denied = requireAdmin(user);
      if (denied) return denied;
      const body = await request.json().catch(() => ({}));
      return ok({ id: await createBranch(body) });
    }
    if (key === 'branches/update' && method === 'POST') {
      const denied = requireAdmin(user);
      if (denied) return denied;
      const body = await request.json().catch(() => ({}));
      return ok(await editBranch(body));
    }

    if (key === 'notifications/test-email' && method === 'POST') {
      const denied = requireAdmin(user);
      if (denied) return denied;
      enforceRateLimit(request, 'admin:test-email', { limit: 5, windowMs: 10 * 60 * 1000 });
      const body = await request.json().catch(() => ({}));
      return ok(await sendTestEmail(body));
    }

    if (key === 'outbox' && method === 'GET') {
      const denied = requireAdmin(user);
      if (denied) return denied;
      return ok(await listOutboxEvents());
    }

    if (key === 'audit' && method === 'GET') {
      const denied = requireAdmin(user);
      if (denied) return denied;
      return ok(await listAudit());
    }

    if (key === 'shop/analytics/details' && method === 'GET') {
      const denied = requireAdmin(user);
      if (denied) return denied;
      const days = Number(request.nextUrl.searchParams.get('days') || 14);
      const eventName = String(request.nextUrl.searchParams.get('event') || '');
      return ok(await getShopAnalyticsDetails(eventName, days));
    }

    if (key === 'shop/analytics/sales' && method === 'GET') {
      const denied = requireAdmin(user);
      if (denied) return denied;
      const days = Number(request.nextUrl.searchParams.get('days') || 14);
      return ok(await getShopAnalyticsSalesDetails(days));
    }

    if (key === 'shop/analytics' && method === 'GET') {
      const denied = requireAdmin(user);
      if (denied) return denied;
      const days = Number(new URL(request.url).searchParams.get('days')) || 14;
      return ok(await getShopAnalytics(days));
    }

    if (key === 'shop/orders' && method === 'GET') {
      const denied = requireAdmin(user);
      if (denied) return denied;
      return ok(await listAdminOnlineOrders());
    }
    if (key === 'shop/orders/detail' && method === 'GET') {
      const denied = requireAdmin(user);
      if (denied) return denied;
      const reference = new URL(request.url).searchParams.get('reference') || '';
      return ok(await getAdminOnlineOrderDetail(reference));
    }
    if (key === 'shop/orders/fulfil' && method === 'POST') {
      const denied = requireAdmin(user);
      if (denied) return denied;
      const body = await request.json().catch(() => ({}));
      return ok(await fulfilPaidOrder(body.reference));
    }

    return fail('Endpoint not found.', 404);
  } catch (failure) {
    if (failure instanceof AppError) {
      const limited = failure.code === 'LOGIN_LOCKED' || failure.code === 'RATE_LIMITED';
      const invalidWebhookSignature = key === 'shop/paystack/webhook' && failure.code === 'INVALID_SIGNATURE';
      const retryAfter = failure.code === 'RATE_LIMITED'
        ? Math.max(1, Number(failure.details?.retryAfter) || 60)
        : 900;
      return fail(
        failure.message,
        invalidWebhookSignature ? 401 : limited ? 429 : 400,
        { code: failure.code, details: failure.details },
        limited ? { 'Retry-After': String(retryAfter) } : {}
      );
    }
    console.error(`[api] ${method} /api/${key}`, failure);
    return fail(
      process.env.NODE_ENV === 'production'
        ? 'Something went wrong. Please try again.'
        : failure.message || 'Something went wrong.',
      500,
      { code: 'INTERNAL_ERROR' }
    );
  }
}

export const GET = handle;
export const POST = handle;
