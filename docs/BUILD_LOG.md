# Build log

## Day 1 — Wed Dec 16
**Shipped:**
- Next.js 16 + Tailwind v4 + Convex + WorkOS AuthKit (`proxy.ts`, sign-in/up/callback routes)
- Schema: users, sites, scans, findings, scanEvents, usage
- Ahead of plan (Thu): add site + ownership verification, scan lifecycle, live event log UI, report UI shell
- Security baked in: owner checks on every read (`convex/lib/access.ts`), SSRF-safe fetch
  (`convex/pipeline/safeFetch.ts`: https only, private-IP DNS check, no redirects, size cap),
  2 scans/day, 24h cache, verify cooldown, watchdog that fails stuck scans after 15 min
**Broke:** Next 16 prerender rejects `ConvexReactClient` (calls `Math.random()`) outside Suspense.
**Fixed:** Suspense boundary around the provider with a static header fallback.
**Partner tools touched:** Convex, WorkOS
**Next:** Firecrawl map/scrape stage; deploy to Vercel; turn on Entire.

## Day 2 — Fri Dec 25
Missed the Week 1 deadline. Now targeting Week 2 (closes Mon Dec 28, 1:29 PM IST).

**Shipped:**
- Full scan pipeline: Firecrawl crawl → live checks → Daytona sandbox → Mastra checker → report
- Checks for leaked keys, exposed files, source maps, headers, cookies, dependencies and unprotected Convex functions
- `demo-target/`: vulnerable notes app on its own Convex deployment. A live scan found every bug planted on the site
- Simpler start: paste one GitHub or website link, scan public repos with no setup, prove a site from GitHub
- Live at https://breakbot-delta.vercel.app
- 18 tests for the check logic (`npm test`)
**Broke:**
- Daytona rejects `domainAllowList` on this account tier, so the repo stage was skipped
- `gpt-oss-120b` flagged a harmless note counter as a leak in 2 of 3 runs
- Two apps in one repo with the same function name could swap AI verdicts
- `setStage` could bring a timed-out scan back to "running"
- A security review of the first push found that DNS could change between check and request, that function source could carry unmasked keys, and that npm read the scanned repo's own `.npmrc`
**Fixed:** all of the above. Gemini Flash-Lite is now the first checker model, with Groq and OpenRouter as backups.
**Partner tools touched:** Convex, Firecrawl, Daytona, Mastra
**Next:** Support private repos, save the demo scan, add Sentry, record the demo.
