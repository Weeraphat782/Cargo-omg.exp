import { createHash } from 'crypto';
import { NextRequest, NextResponse } from 'next/server';
import { getPublicAwbStatus } from '@/lib/awb-tracking/service';
import {
  AWB_NOT_FOUND_MESSAGE,
  consumeRateLimit,
  parsePublicAwb,
  publicAwbCorsHeaders,
  publicAwbRateLimitPerMin,
} from '@/lib/awb-tracking/public-status';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

// ponytail: in-memory per instance, resets on cold start. Upgrade to Vercel WAF or a shared store if one IP spreads across isolates.
const hitsByIp = new Map<string, number[]>();

const CACHE_HIT = 'public, s-maxage=60, stale-while-revalidate=60';

function clientIp(request: NextRequest): string {
  const forwarded = request.headers.get('x-forwarded-for');
  if (forwarded) return forwarded.split(',')[0]?.trim() || 'unknown';
  return request.headers.get('x-real-ip')?.trim() || 'unknown';
}

function ipKey(ip: string): string {
  return createHash('sha256').update(ip).digest('hex').slice(0, 16);
}

function json(
  data: unknown,
  status: number,
  origin: string | null,
  extra?: Record<string, string>
): NextResponse {
  const headers = new Headers({ ...publicAwbCorsHeaders(origin), ...extra });
  return NextResponse.json(data, { status, headers });
}

export function OPTIONS(request: NextRequest) {
  return new NextResponse(null, {
    status: 204,
    headers: publicAwbCorsHeaders(request.headers.get('origin')),
  });
}

export async function GET(request: NextRequest) {
  const origin = request.headers.get('origin');
  const key = ipKey(clientIp(request));
  const limit = consumeRateLimit(hitsByIp.get(key) ?? [], Date.now(), publicAwbRateLimitPerMin());
  if (hitsByIp.size > 5000) hitsByIp.clear();
  hitsByIp.set(key, limit.timestamps);
  if (!limit.allowed) {
    return json(
      { error: 'rate_limited', message: 'Too many tracking requests. Try again in a minute.' },
      429,
      origin,
      { 'Retry-After': String(limit.retryAfterSec), 'Cache-Control': 'no-store' }
    );
  }

  const parsed = parsePublicAwb(request.nextUrl.searchParams.get('awb') ?? '');
  if (!parsed.ok) {
    return json({ error: parsed.error, message: parsed.message }, 400, origin, {
      'Cache-Control': 'no-store',
    });
  }

  try {
    const body = await getPublicAwbStatus(parsed.digits, parsed.display);
    if (!body) {
      return json(
        { found: false, awb: parsed.display, message: AWB_NOT_FOUND_MESSAGE },
        404,
        origin,
        { 'Cache-Control': CACHE_HIT }
      );
    }
    return json(body, 200, origin, { 'Cache-Control': CACHE_HIT });
  } catch (err) {
    console.error('[public awb-status]', err);
    return json(
      { error: 'unavailable', message: 'Tracking is temporarily unavailable.' },
      503,
      origin,
      { 'Cache-Control': 'no-store' }
    );
  }
}
