"use node";

import { classifyExposed, PROBE_PATHS, sourceMapFinding, sourceMapSources } from "../lib/checks/exposedFiles";
import { checkHeaders } from "../lib/checks/headers";
import { scriptUrls } from "../lib/checks/html";
import { scanSecrets } from "../lib/checks/secrets";
import type { NewFinding } from "../lib/checks/types";
import { safeGet, type SafeResponse } from "./safeFetch";

const GAP_MS = 1_000; // at most one request per second to the live site
const MAX_SCRIPTS = 20;
const MAX_MAPS = 3;
const JS_BYTES = 5_000_000;

/** GET-only checks against the verified origin. Throws only if the home page is unreachable. */
export async function liveChecks(
  origin: string,
  crawledScripts: string[],
  log: (m: string) => Promise<unknown>,
): Promise<NewFinding[]> {
  let last = 0;
  const get = async (url: string, maxBytes?: number): Promise<SafeResponse> => {
    const wait = last + GAP_MS - Date.now();
    if (wait > 0) await new Promise((r) => setTimeout(r, wait));
    last = Date.now();
    return await safeGet(url, { maxBytes });
  };

  // Home page, following a few redirects but never leaving the verified origin.
  let url = origin + "/";
  let home = await get(url);
  for (let i = 0; i < 3 && home.redirectedTo && new URL(home.redirectedTo).origin === origin; i++) {
    url = home.redirectedTo;
    home = await get(url);
  }
  if (home.status >= 500) throw new Error(`The site returned HTTP ${home.status}.`);

  const findings = checkHeaders(url, home.headers, home.headers.getSetCookie());
  await log("Checked security headers and cookies.");

  const seen = new Set<string>();
  findings.push(...scanSecrets(home.body, url, seen));

  const scripts = [...new Set([...scriptUrls(home.body, url), ...crawledScripts])]
    .filter((s) => new URL(s).origin === origin)
    .slice(0, MAX_SCRIPTS);
  const maps: { url: string; sources: string[] }[] = [];
  let mapTries = 0;
  let read = 0;
  for (const script of scripts) {
    try {
      const js = await get(script, JS_BYTES);
      if (js.status !== 200) continue;
      read++;
      findings.push(...scanSecrets(js.body, script, seen));

      const ref = /\/\/[#@]\s*sourceMappingURL=(\S+)\s*$/.exec(js.body.slice(-2_000))?.[1];
      if (ref?.startsWith("data:") || mapTries >= MAX_MAPS) continue;
      const bare = new URL(script);
      bare.search = "";
      const mapUrl = ref ? new URL(ref, script).toString() : `${bare}.map`;
      if (new URL(mapUrl).origin !== origin) continue;
      mapTries++;
      const map = await get(mapUrl, JS_BYTES);
      const sources = map.status === 200 ? sourceMapSources(map.body) : null;
      if (sources) {
        maps.push({ url: mapUrl, sources });
        findings.push(...scanSecrets(map.body, mapUrl, seen));
      }
    } catch {
      await log(`Could not read ${new URL(script).pathname}`);
    }
  }
  await log(`Searched ${read} script${read === 1 ? "" : "s"} for leaked keys.`);

  const mapHit = sourceMapFinding(maps);
  if (mapHit) findings.push(mapHit);
  for (const path of PROBE_PATHS) {
    try {
      const res = await get(origin + path, 64_000);
      const hit = classifyExposed(origin, path, res.status, res.body);
      // .git/config and .git/HEAD prove the same problem; report it once.
      if (hit && !findings.some((f) => f.title === hit.title)) findings.push(hit);
    } catch {
      await log(`Could not request ${path}`);
    }
  }
  await log("Checked for exposed files.");
  return findings;
}
