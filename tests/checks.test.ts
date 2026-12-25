import assert from "node:assert/strict";
import { test } from "node:test";
import { findSuspects } from "../convex/lib/checks/convexAuth";
import { parseAudit } from "../convex/lib/checks/dependencies";
import { classifyExposed, sourceMapFinding, sourceMapSources } from "../convex/lib/checks/exposedFiles";
import { checkHeaders } from "../convex/lib/checks/headers";
import { pickPages, scriptUrls } from "../convex/lib/checks/html";
import { scanSecrets } from "../convex/lib/checks/secrets";
import { checkRepoFiles } from "../convex/lib/checks/repoFiles";
import { parseTarget, publicFolder, verifyFileOnGitHub } from "../convex/lib/url";
import { survivalScore } from "../convex/lib/score";

// Fake keys are assembled at runtime so secret scanners don't flag this file.
const groq = "gs" + "k_" + "aB3dE5fG7hJ9kL1mN3pQ5rS7tU9vW1xY3zA5bC7dE9fG1hJ3kL5m";

test("secrets: finds a key once, masks it everywhere", () => {
  const seen = new Set<string>();
  const hits = scanSecrets(`const k="${groq}";`, "https://a.dev/x.js", seen);
  assert.equal(hits.length, 1);
  assert.equal(hits[0].severity, "critical");
  assert.ok(!JSON.stringify(hits).includes(groq));
  assert.equal(scanSecrets(groq, "https://a.dev/y.js", seen).length, 0);
});

test("secrets: ignores public keys and placeholders", () => {
  const anon = `eyJhbGciOiJIUzI1NiJ9.${btoa(JSON.stringify({ role: "anon", iss: "supabase" })).replace(/=/g, "")}.abcdefghijklmnop`;
  const text = ["pk_live_" + "a1B2c3D4e5F6g7H8", "sk-" + "x".repeat(48), anon].join("\n");
  assert.deepEqual(scanSecrets(text, "x"), []);
});

test("secrets: flags Supabase service_role", () => {
  const jwt = `eyJhbGciOiJIUzI1NiJ9.${btoa(JSON.stringify({ role: "service_role", iss: "supabase" })).replace(/=/g, "")}.abcdefghijklmnop`;
  assert.equal(scanSecrets(jwt, "x")[0]?.severity, "critical");
});

test("headers: bare response vs hardened response", () => {
  assert.equal(checkHeaders("https://a.dev/", new Headers(), []).length, 4);
  const good = new Headers({
    "content-security-policy": "default-src 'self'; frame-ancestors 'none'",
    "strict-transport-security": "max-age=31536000",
    "x-content-type-options": "nosniff",
  });
  assert.deepEqual(checkHeaders("https://a.dev/", good, ["session=abc; HttpOnly; Secure; SameSite=Lax"]), []);
  const weak = checkHeaders("https://a.dev/", good, ["session=supersecret; Path=/"]);
  assert.equal(weak.length, 1);
  assert.ok(!JSON.stringify(weak).includes("supersecret"));
});

test("exposed files: real .env yes, SPA fallback no, values never kept", () => {
  const hit = classifyExposed("https://a.dev", "/.env", 200, "DB_PASSWORD=hunter2\nexport API_KEY=zzz");
  assert.equal(hit?.severity, "critical");
  assert.ok(!JSON.stringify(hit).includes("hunter2"));
  assert.equal(classifyExposed("https://a.dev", "/.env", 200, "<!DOCTYPE html><a href='?A=1'>"), null);
  assert.equal(classifyExposed("https://a.dev", "/.env", 404, "A=1"), null);
  assert.equal(classifyExposed("https://a.dev", "/.git/HEAD", 200, "ref: refs/heads/main\n")?.severity, "high");
  assert.equal(classifyExposed("https://a.dev", "/.git/config", 200, "not git"), null);
});

test("source maps: detected even when cut off, html fallback ignored", () => {
  const map = '{"version":3,"sources":["src/a.ts","node_modules/b.js"],"sourcesContent":["const a = 1';
  assert.deepEqual(sourceMapSources(map), ["src/a.ts", "node_modules/b.js"]);
  assert.equal(sourceMapSources("<html></html>"), null);
  assert.match(sourceMapFinding([{ url: "https://a.dev/a.js.map", sources: sourceMapSources(map)! }])!.evidence, /src\/a\.ts/);
});

test("html: same-origin scripts only; home page first", () => {
  const html = `<script src="/a.js"></script><script async src='https://cdn.x/b.js'></script><script>1</script>`;
  assert.deepEqual(scriptUrls(html, "https://a.dev/p"), ["https://a.dev/a.js"]);
  assert.deepEqual(
    pickPages("https://a.dev", ["https://a.dev/blog", "https://a.dev/login?x=1", "https://b.dev/", "https://a.dev/i.png"], 5),
    ["https://a.dev/", "https://a.dev/login", "https://a.dev/blog"],
  );
});

test("convex auth: flags unauthenticated public functions, follows helpers", () => {
  const { publicCount, suspects, unparsed } = findSuspects([
    { path: "convex/lib/auth.ts", text: `export async function getUser(ctx: any) { return await ctx.auth.getUserIdentity(); }
      export const requireOwner = async (ctx: any) => { const u = await getUser(ctx); if (!u) throw new Error("no"); };` },
    { path: "convex/notes.ts", text: `import { query as q, mutation, internalQuery } from "./_generated/server";
      // ctx.auth.getUserIdentity() is only mentioned here
      export const all = q({ args: {}, handler: async (ctx) => ctx.db.query("notes").collect() });
      export const mine = q({ args: {}, handler: async (ctx) => { await requireOwner(ctx); return []; } });
      export const remove = mutation(async (ctx, a: { id: any }) => { await ctx.db.delete(a.id); });
      export const hidden = internalQuery({ args: {}, handler: async (ctx) => ctx.db.query("notes").collect() });` },
    { path: "convex/broken.ts", text: "export const = {" },
  ]);
  assert.equal(publicCount, 3);
  assert.deepEqual(suspects.map((s) => [s.id, s.kind]), [["notes:all", "query"], ["notes:remove", "mutation"]]);
  assert.deepEqual(unparsed, ["convex/broken.ts"]);
});

test("dependencies: parses audit output, rejects a failed audit", () => {
  const audit = JSON.stringify({ vulnerabilities: {
    lodash: { name: "lodash", severity: "high", isDirect: true, range: "<4.17.21", via: [{ title: "Prototype Pollution", url: "https://x" }], fixAvailable: true },
    parent: { name: "parent", severity: "critical", via: ["lodash"], fixAvailable: false },
    small: { name: "small", severity: "moderate", via: [{ title: "ReDoS" }], fixAvailable: false },
  } });
  assert.deepEqual(parseAudit(audit, ".").map((f) => [f.title.split(" ")[0], f.severity]), [["lodash", "high"], ["small", "medium"]]);
  assert.throws(() => parseAudit(JSON.stringify({ error: { summary: "ENOLOCK" } }), "."), /ENOLOCK/);
});

test("score: one noisy check can't sink the score alone", () => {
  assert.equal(survivalScore([]), 100);
  assert.equal(survivalScore(Array(10).fill({ severity: "critical", checkId: "secrets" })), 60);
});

test("one box: tells repos and websites apart, forgives missing https", () => {
  assert.deepEqual(parseTarget("github.com/me/app"), { repoUrl: "https://github.com/me/app" });
  assert.deepEqual(parseTarget(" http://www.github.com/me/app.git "), { repoUrl: "https://github.com/me/app" });
  assert.deepEqual(parseTarget("https://github.com/me/app/tree/main/src"), { repoUrl: "https://github.com/me/app" });
  assert.deepEqual(parseTarget("example.com/about"), { url: "https://example.com" });
  assert.deepEqual(parseTarget("github.com.evil.dev/me/app"), { url: "https://github.com.evil.dev" });
  for (const bad of ["", "localhost:3000", "127.0.0.1", "http://169.254.169.254/", "github.com/me", "file:///etc/passwd"]) {
    assert.throws(() => parseTarget(bad), Error, bad);
  }
});

test("GitHub link: file name and token are filled in for the right folder", () => {
  const u = new URL(verifyFileOnGitHub("https://github.com/me/app", "feat/x", publicFolder(["package.json", "public"]), "breakbot-1"));
  assert.equal(u.pathname, "/me/app/new/feat/x");
  assert.equal(u.searchParams.get("filename"), "public/.well-known/breakbot-verify.txt");
  assert.equal(u.searchParams.get("value"), "breakbot-1");
  assert.equal(publicFolder(["index.html", "style.css"]), "");
  assert.equal(publicFolder(["package.json", "svelte.config.js"]), "static");
});

test("repo files: committed .env yes; examples, placeholders and public values no", () => {
  const hits = checkRepoFiles([
    { path: "app/.env", text: "API_KEY=hunter2hunter2\nVITE_API_KEY=abcdefgh\nPORT=3000" },
    { path: ".env.example", text: "API_KEY=hunter2hunter2" },
    { path: ".env.local", text: "API_KEY=your-key-here\nSECRET=\nTOKEN=" },
    { path: "src/a.ts", text: `const k = "${groq}"` },
  ]);
  assert.deepEqual(hits.map((h) => h.checkId), ["exposedFiles", "secrets"]);
  assert.match(hits[0].evidence, /: API_KEY$/);
  assert.ok(!JSON.stringify(hits).includes("hunter2") && !JSON.stringify(hits).includes(groq));
});
