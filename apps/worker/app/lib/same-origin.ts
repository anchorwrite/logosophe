/** Accept the actual request origin or an explicitly configured application
 * origin. Never use caller-supplied forwarding headers to authorize a write.
 * The request URL matters for local Workers behind a development tunnel. */
export function sameOriginRequest(request: Request, ...applicationUrls: (string | undefined)[]): boolean {
  const origin = request.headers.get('origin');
  if (!origin) return false;
  try {
    const source = new URL(origin);
    if (!['http:', 'https:'].includes(source.protocol) || source.origin !== origin) return false;
    return [request.url, ...applicationUrls].some(value => {
      if (!value) return false;
      try { return new URL(value).origin === origin; } catch { return false; }
    });
  } catch { return false; }
}
