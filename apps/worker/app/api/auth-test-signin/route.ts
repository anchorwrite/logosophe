// GET /api/auth-test-signin?token=...&callbackUrl=...
// Validates a test session token, signs the BA session cookie via HMAC-SHA256,
// and sets it directly in the response before redirecting to harbor.
// Must be a Route Handler (not a Server Component) to set cookies.

import { NextRequest, NextResponse } from 'next/server';
import { getCloudflareContext } from '@opennextjs/cloudflare';
import { createAuth } from '@/auth';
import { createTestBrowserSession } from '@/lib/test-session-access';
import { safeRedirectPath } from '@/lib/safe-redirect';

export async function GET(request: NextRequest) {
  const { searchParams } = new URL(request.url);
  const token = searchParams.get('token');
  // Same-site paths only (an absolute or // URL here made this an open redirect)
  const callbackUrl = safeRedirectPath(searchParams.get('callbackUrl'));

  const { env } = await getCloudflareContext({ async: true });

  const baseURL =
    (env as any).AUTH_URL ||
    process.env.AUTH_URL ||
    'https://www.logosophe.com';

  if (!token) {
    return NextResponse.redirect(new URL('/dashboard/test-users?error=no-token', baseURL));
  }

  const browser = await createTestBrowserSession(env.DB, token);
  if (!browser) {
    return NextResponse.redirect(new URL('/dashboard/test-users?error=invalid-token', baseURL));
  }

  const baAuth = await createAuth();
  const ctx = await baAuth.$context;
  const secret = ctx.secret;
  const cookieName = ctx.authCookies.sessionToken.name;
  const cookieAttributes = ctx.authCookies.sessionToken.attributes;

  // Sign the token with HMAC-SHA256 (same as better-call's serializeSignedCookie)
  const secretBuf = new TextEncoder().encode(secret);
  const key = await crypto.subtle.importKey(
    'raw',
    secretBuf,
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  );
  const signatureBuffer = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(browser.token));
  const signatureB64 = btoa(String.fromCharCode(...new Uint8Array(signatureBuffer)));
  // BA's signCookieValue does: encodeURIComponent(`${value}.${signature}`)
  // Set-Cookie header must contain this encoded value directly — do NOT use
  // NextResponse.cookies.set() which calls encodeURIComponent again (double-encode).
  const cookieValue = encodeURIComponent(`${browser.token}.${signatureB64}`);

  const httpOnly = cookieAttributes.httpOnly ?? true;
  const secure = cookieAttributes.secure ?? true;
  const sameSite = (cookieAttributes.sameSite as string) ?? 'lax';
  const path = cookieAttributes.path ?? '/';
  const maxAge = Math.max(0, Math.floor((Date.parse(browser.expiresAt) - Date.now()) / 1000));

  const sameSiteStr = sameSite.charAt(0).toUpperCase() + sameSite.slice(1);
  const cookieParts = [`${cookieName}=${cookieValue}`];
  if (httpOnly) cookieParts.push('HttpOnly');
  if (secure) cookieParts.push('Secure');
  cookieParts.push(`SameSite=${sameSiteStr}`);
  cookieParts.push(`Path=${path}`);
  cookieParts.push(`Max-Age=${maxAge}`);

  const redirectResponse = NextResponse.redirect(new URL(callbackUrl, baseURL));
  redirectResponse.headers.append('set-cookie', cookieParts.join('; '));

  redirectResponse.headers.set('Cache-Control', 'private, no-store');
  redirectResponse.headers.set('Referrer-Policy', 'no-referrer');
  return redirectResponse;
}
