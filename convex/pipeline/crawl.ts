"use node";

import { Firecrawl } from "firecrawl";
import { pickPages, scriptUrls } from "../lib/checks/html";

const MAX_PAGES = 8; // 1 Firecrawl credit per page, plus 1 for the map

/** Map the site, then render its key pages in Firecrawl's browser to find every script they load. */
export async function crawl(origin: string, log: (m: string) => Promise<unknown>) {
  const firecrawl = new Firecrawl({ apiKey: process.env.FIRECRAWL_API_KEY! });
  const map = await firecrawl.map(origin, { limit: 50, sitemap: "include", includeSubdomains: false });
  const pages = pickPages(origin, map.links.map((l) => l.url), MAX_PAGES);
  await log(`Firecrawl mapped ${map.links.length} URLs. Rendering ${pages.length} of them.`);

  const scripts = new Set<string>();
  const crawled: string[] = [];
  for (const page of pages) {
    try {
      const doc = await firecrawl.scrape(page, { formats: ["rawHtml"], onlyMainContent: false, maxAge: 0, timeout: 30_000 });
      for (const s of scriptUrls(doc.rawHtml ?? "", page)) scripts.add(s);
      crawled.push(page);
      await log(`Crawled ${new URL(page).pathname}`);
    } catch {
      await log(`Could not render ${new URL(page).pathname}`);
    }
  }
  if (crawled.length === 0) throw new Error("Firecrawl could not render any page");
  return { pages: crawled, scripts: [...scripts] };
}
