import { AppError } from '../errors';

// Lightweight fixed-window limiter for public, unauthenticated endpoints
// (checkout initialisation, order tracking and analytics events). It is a
// safety net against accidental floods and scripted abuse, not a distributed
// quota: each server instance keeps its own counters. Limits are intentionally
// generous so normal shopping is never interrupted.
const buckets = new Map();
const MAX_BUCKETS = 5000;

function clientIp(request) {
  const forwarded = request.headers.get('x-forwarded-for');
  if (forwarded) return forwarded.split(',')[0].trim();
  return request.headers.get('x-real-ip') || 'unknown';
}

function prune(now) {
  if (buckets.size <= MAX_BUCKETS) return;
  for (const [key, bucket] of buckets) {
    if (bucket.resetAt <= now) buckets.delete(key);
  }
}

export function enforceRateLimit(request, scope, { limit, windowMs }) {
  const now = Date.now();
  const key = `${scope}|${clientIp(request)}`;
  let bucket = buckets.get(key);

  if (!bucket || bucket.resetAt <= now) {
    bucket = { count: 0, resetAt: now + windowMs };
    buckets.set(key, bucket);
  }
  bucket.count += 1;
  prune(now);

  if (bucket.count > limit) {
    const retryAfter = Math.max(1, Math.ceil((bucket.resetAt - now) / 1000));
    throw new AppError(
      'Too many requests. Please wait a moment and try again.',
      'RATE_LIMITED',
      { retryAfter }
    );
  }

  return { remaining: Math.max(0, limit - bucket.count), resetAt: bucket.resetAt };
}
