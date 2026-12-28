export interface EmailOriginEnv { AUTH_URL?: string; NEXTAUTH_URL?: string; APP_BASE_URL?: string }

/** Only application-owned hosts or loopback are valid destinations for subscription links. */
export function trustedEmailOrigin(value: string | null | undefined): string | undefined {
  if (!value) return undefined;
  try {
    const url=new URL(value);
    if (url.username||url.password) return undefined;
    const local=url.hostname==='localhost'||url.hostname.endsWith('.localhost')||url.hostname==='127.0.0.1'||url.hostname==='[::1]';
    const publicHost=['logosophe.com','www.logosophe.com','local-dev.logosophe.com','dev.logosophe.com'].includes(url.hostname);
    if (local&&['http:','https:'].includes(url.protocol)||publicHost&&url.protocol==='https:') return url.origin;
  } catch { /* Invalid configuration or an untrusted header must not supply email links. */ }
  return undefined;
}

/** Browser origin wins over stale build-time/canonical config behind the dev tunnel.
 * Runtime bindings take precedence over process defaults when no browser origin exists. */
export function publicEmailOrigin(request: Request | undefined,env: EmailOriginEnv): string {
  if (request) {
    for (const value of [request.headers.get('origin'),request.headers.get('referer'),request.url]) {
      const origin=trustedEmailOrigin(value);
      if (origin) return origin;
    }
  }
  const defaults:EmailOriginEnv=typeof process==='undefined'?{}:{AUTH_URL:process.env.AUTH_URL,NEXTAUTH_URL:process.env.NEXTAUTH_URL,APP_BASE_URL:process.env.APP_BASE_URL};
  for (const value of [env.AUTH_URL,env.NEXTAUTH_URL,env.APP_BASE_URL,defaults.AUTH_URL,defaults.NEXTAUTH_URL,defaults.APP_BASE_URL]) {
    const origin=trustedEmailOrigin(value);
    if (origin) return origin;
  }
  if (request) throw new Error('No trusted subscription email origin is available.');
  return 'https://www.logosophe.com';
}
