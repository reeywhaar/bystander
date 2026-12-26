/**
 * A URL as somebody would say it out loud.
 *
 * The scheme, a leading www and a bare trailing slash all carry nothing — every site here is
 * served over one of two schemes and the difference is not a list's business — and dropping
 * them is most of what makes an address short enough to sit under a name without eliding.
 *
 * Left alone if it will not parse. A feed whose site URL is malformed is a thing to show as
 * it is rather than a thing to guess at, and the browser will say so when it is clicked.
 */
export function plainly(raw: string) {
  try {
    const url = new URL(raw);
    const host = url.host.startsWith("www.") ? url.host.slice(4) : url.host;
    const shown = host + url.pathname + url.search;
    return shown.endsWith("/") ? shown.slice(0, -1) : shown;
  } catch {
    return raw;
  }
}
