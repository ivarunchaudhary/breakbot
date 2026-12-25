# Hackathon log

- **Project:** BreakBot
- **Event:** Build Break
- **What it does:** Scans public GitHub repos and websites you own for leaked keys, exposed files, weak headers, unprotected Convex functions and vulnerable packages, and explains how to fix each one.
- **Live app:** https://breakbot-delta.vercel.app
- **Repo:** https://github.com/ivarunchaudhary/breakbot
- **Frontend:** Vercel
- **Convex deployment:** https://vivid-boar-284.convex.cloud
- **Components:** none
- **Partner stack:** convex, workos, firecrawl, daytona, mastra
- **Convex features:** schema, indexes, queries, mutations, actions, scheduled functions, realtime queries
- **Auth:** WorkOS
- **AI models:** google/gemini-3.5-flash-lite, groq/openai/gpt-oss-120b, openrouter/openrouter/free
- **Started:** 2026-12-16T17:16:27Z
- **Last updated:** 2026-12-25T17:46:46Z

## Partner evidence

- **Convex:** schema, queries, mutations, and a scan pipeline of actions chained by the scheduler (`convex/schema.ts`, `convex/scans.ts`, `convex/pipeline/run.ts`)
- **WorkOS:** AuthKit sign-in and token checks (`convex/auth.config.ts`, `proxy.ts`, `components/ConvexClientProvider.tsx`)
- **Firecrawl:** maps the site and renders its pages to find every script they load (`convex/pipeline/crawl.ts`)
- **Daytona:** throwaway sandbox that clones the repo and runs `npm audit` (`convex/pipeline/sandbox.ts`)
- **Mastra:** checker agent that reviews suspicious Convex functions and reporter agent that writes the summary (`convex/pipeline/agents.ts`)

## Log

### 2026-12-16 - working tree
Set up sign-in, sites, ownership verification through a token file, scan limits, and the live scan page.
User-supplied URLs go through a fetch wrapper that refuses private addresses and redirects
(`convex/sites.ts`, `convex/pipeline/verify.ts`, `convex/pipeline/safeFetch.ts`).

### 2026-12-25 - working tree
Built the scan pipeline: Firecrawl crawl, live checks for leaked keys, exposed files and headers, a Daytona
repo scan, and Mastra agents that confirm unprotected Convex functions and write the summary. A check that
cannot run is listed in the report instead of being ignored (`convex/pipeline/`, `convex/lib/checks/`).
Added a deliberately vulnerable demo app with fake data and tests for every check (`demo-target/`, `tests/checks.test.ts`).
Made it usable without a terminal: one box takes a GitHub or website link, public repos scan with no setup, and
the ownership file is pre-filled on GitHub (`components/ProveOwnership.tsx`, `convex/sites.ts`, `convex/lib/url.ts`).
Repo scans now also find committed keys and `.env` files (`convex/lib/checks/repoFiles.ts`).
Deployed the app to Vercel and the backend to a production Convex deployment.
