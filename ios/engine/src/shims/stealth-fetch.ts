/**
 * Upstream sends some requests under a made-up home IP address and a random
 * browser name, to spread one server's traffic. A phone asks for itself, once,
 * from its own connection, so it says so plainly.
 */
const UA = 'Osiris-iOS/1.0 (+https://github.com/simplifaisoul/osiris)';
export const stealthHeaders = (extra?: Record<string, string>) => ({ 'User-Agent': UA, 'Accept-Language': 'en-US,en;q=0.9', ...extra });
export async function stealthFetch(url: string | URL | Request, init: RequestInit = {}): Promise<Response> {
  const extra = init.headers ? Object.fromEntries(new Headers(init.headers).entries()) : undefined;
  return fetch(url, { ...init, headers: stealthHeaders(extra), signal: init.signal ?? AbortSignal.timeout(30_000) });
}
