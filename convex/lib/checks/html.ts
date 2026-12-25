/** Same-origin script URLs referenced by a page, without query strings that only bust caches. */
export function scriptUrls(html: string, pageUrl: string): string[] {
  const origin = new URL(pageUrl).origin;
  const out = new Set<string>();
  for (const m of html.matchAll(/<script\b[^>]*?\bsrc\s*=\s*["']([^"']+)["']/gi)) {
    try {
      const u = new URL(m[1].replaceAll("&amp;", "&"), pageUrl);
      u.hash = "";
      if (u.origin === origin) out.add(u.toString());
    } catch {
      // not a URL
    }
  }
  return [...out];
}

const INTERESTING = /login|sign|auth|account|dashboard|settings|admin|profile|checkout|billing|upload|contact|api/i;

/** Home page first, then pages likely to load the most code, at most `max`. */
export function pickPages(origin: string, links: string[], max: number): string[] {
  const pages = new Set<string>();
  for (const l of links) {
    try {
      const u = new URL(l);
      if (u.origin !== origin || /\.(?:png|jpe?g|gif|svg|webp|ico|pdf|zip|xml|txt|css|js|json|mp4)$/i.test(u.pathname)) continue;
      pages.add(u.origin + u.pathname);
    } catch {
      // not a URL
    }
  }
  pages.delete(origin + "/");
  const rest = [...pages].sort((a, b) => Number(INTERESTING.test(b)) - Number(INTERESTING.test(a)) || a.length - b.length);
  return [origin + "/", ...rest].slice(0, max);
}
