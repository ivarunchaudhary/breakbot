# BreakBot demo target

A small notes app with security bugs left in **on purpose**, so BreakBot has something safe to scan.
All data and keys are fake. Do not copy this code.

| Planted bug | Where |
|---|---|
| Anyone can read every user's notes | `convex/notes.ts` `listAll` |
| Anyone can change any note | `convex/notes.ts` `togglePin` |
| API key in the frontend bundle | `convex/http.ts` `/assets/app.js` |
| Public source map | `convex/http.ts` `/assets/app.js.map` |
| Public `.env` file | `convex/http.ts` `/.env` |
| No security headers, weak session cookie | `convex/http.ts` `/` |
| Outdated dependency with known advisories | `package.json` (`lodash` 4.17.15) |

`notes.mine` and `notes.count` are safe, and are there to check that BreakBot does not report them.
