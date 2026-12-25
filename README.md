# 🔨 BreakBot

**AI wrote it. AI reviewed it. Nobody actually attacked it. Until now.**

BreakBot is a security checker for apps built with AI tools like Claude Code, Cursor and Lovable. Paste a GitHub or website link. It looks for the ways a stranger could break in, then explains each problem and how to fix it.

Built for [Build Break](https://buildbreak.sh/) with Convex, WorkOS, Firecrawl, Daytona and Mastra.

> **Status:** works locally. A hosted version is on the way.

## Why

Code review reads your code. It doesn't see your running app, so it can miss a key that ended up in your website's files, an `.env` file anyone can download, or a database function that forgot to check who is asking. BreakBot looks at both.

## How to use it

1. **Sign in** and paste your GitHub link or website link.
2. **Scan your code** right away. Public GitHub repos need no setup.
3. **Scan your live website** once you show it is yours. Click **Open GitHub**, commit the file we filled in for you, and BreakBot unlocks the website scan when your site updates.
4. **Read the report.** You get a score out of 100, a plain-English summary, and steps to fix each problem.

| Score | Result |
|---|---|
| 80–100 | 🛡️ Survived BreakBot |
| 50–79 | ⚠️ Wounded |
| 0–49 | 💀 Broken |

The score starts at 100. Critical problems cost 25 points, high 15, medium 7 and low 2, and one type of check can cost at most 40. If a check couldn't run, the report says so.

## What it checks

| Check | Looks at | Finds |
|---|---|---|
| Leaked keys | Website and code | API keys, tokens and private keys that anyone can read |
| Exposed files | Website and code | Public or committed `.env` files, a public `.git` folder, source maps |
| Headers and cookies | Website | Missing browser protections, weak session cookies |
| Unprotected Convex functions | Code | Public functions that never check who is calling, confirmed by AI |
| Risky packages | Code | npm packages with known security problems |

## How it works

```
 paste a link
      │
      ▼
 Convex scheduler ── runs each stage and streams progress to the page
      │
      ├─ 1. Crawl        Firecrawl opens your pages and finds every script      (live sites)
      ├─ 2. Live checks  keys, exposed files, headers, cookies                  (live sites)
      ├─ 3. Sandbox      Daytona clones the repo and checks code and packages   (repos)
      ├─ 4. AI review    a Mastra agent decides which open functions matter     (repos)
      └─ 5. Report       score, plus a summary from a second Mastra agent
```

If a service is down, its check is marked as skipped and the rest of the scan carries on.

## Built with

| Partner | What it does here | Code |
|---|---|---|
| **Convex** | Database, live updates, scheduled scan stages | [`convex/`](convex/) |
| **WorkOS** | Sign-in with AuthKit | [`proxy.ts`](proxy.ts), [`convex/auth.config.ts`](convex/auth.config.ts) |
| **Firecrawl** | Maps the site and renders its pages | [`convex/pipeline/crawl.ts`](convex/pipeline/crawl.ts) |
| **Daytona** | Throwaway sandbox for untrusted repos | [`convex/pipeline/sandbox.ts`](convex/pipeline/sandbox.ts) |
| **Mastra** | Checker and reporter agents | [`convex/pipeline/agents.ts`](convex/pipeline/agents.ts) |

The website uses Next.js 16 and Tailwind CSS. The agents use Gemini 3.5 Flash-Lite, then gpt-oss-120b on Groq, then OpenRouter's free models if the earlier ones don't answer.

## Safety

- **Live sites need proof of ownership**, so BreakBot can't be pointed at someone else's website.
- **Read-only.** Live checks only send GET requests, at most one per second.
- **Repo code is never run.** It is cloned into a sandbox that is deleted after the scan, and no BreakBot keys go in.
- **Keys are hidden** in reports, and full values are never saved.
- **Private addresses are blocked**, so a scan can't be aimed at internal networks.
- **Limits:** 2 scans per person per day. Scanning again within 24 hours reopens the last report unless the project changed.

Only scan apps you own or have permission to test. A good score means these checks found little, not that an app is secure.

## Run it yourself

You need Node.js 22.15 or newer, and free accounts with Convex, WorkOS, Firecrawl, Daytona and Google AI Studio. Groq and OpenRouter are optional backups.

**1. Install**

```bash
git clone https://github.com/ivarunchaudhary/breakbot.git
cd breakbot
npm install
cp .env.example .env.local
```

**2. Set up WorkOS.** In the WorkOS dashboard, add `http://localhost:3000/callback` as a redirect URI. Then fill in the WorkOS values in `.env.local`.

**3. Connect Convex and add the backend keys**

```bash
npx convex dev --once --configure new
npx convex env set WORKOS_CLIENT_ID
npx convex env set FIRECRAWL_API_KEY
npx convex env set DAYTONA_API_KEY
npx convex env set GOOGLE_GENERATIVE_AI_API_KEY
npx convex env set GROQ_API_KEY          # optional
npx convex env set OPENROUTER_API_KEY    # optional
```

If the first command asks for `WORKOS_CLIENT_ID`, set it with the second command and run the first again without `--configure new`. To try another AI model first, set `MODEL_CHECKER` or `MODEL_REPORTER`.

**4. Start it**

```bash
npx convex dev    # terminal 1
npm run dev       # terminal 2, then open http://localhost:3000
```

**Check your changes**

```bash
npm test
npm run typecheck
npm run lint
```

## Project layout

```
app/              pages: home, dashboard, scan report, sign-in
components/       ownership steps, live log, findings, score
convex/
  lib/checks/     what counts as a problem (tested)
  pipeline/       the scan stages
  lib/access.ts   who can see what
demo-target/      a deliberately broken app with fake data, for testing scans
tests/            tests for the checks
```

## Not done yet

- Private GitHub repos
- A hosted version and a demo scan you can open without signing in
- Checks for one user reaching another user's data, and for prompt injection
- One-click fixes

Progress is in [hackathon.md](hackathon.md) and the [build log](docs/BUILD_LOG.md).

## License

[MIT](LICENSE)
