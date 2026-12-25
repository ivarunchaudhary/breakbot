import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { findSuspects } from "../convex/lib/checks/convexAuth";
import { parseAudit } from "../convex/lib/checks/dependencies";
import { classifyExposed, sourceMapFinding, sourceMapSources } from "../convex/lib/checks/exposedFiles";
import { checkHeaders } from "../convex/lib/checks/headers";
import { pickPages, scriptUrls } from "../convex/lib/checks/html";
import { scanSecrets } from "../convex/lib/checks/secrets";
import { checkRepoFiles } from "../convex/lib/checks/repoFiles";
import { parseTarget, publicFolder, verifyFileOnGitHub } from "../convex/lib/url";
import { isPublicIp, publicLookup, safeGet, UnsafeTargetError } from "../convex/pipeline/safeFetch";
import { NPM_FLAGS, STAGE } from "../convex/pipeline/sandbox";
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

test("safe fetch: only public addresses are allowed", () => {
  for (const ip of ["8.8.8.8", "192.0.78.9", "172.32.0.1", "2606:4700::1111"]) assert.ok(isPublicIp(ip), ip);
  for (const ip of [
    "127.0.0.1", "10.1.2.3", "169.254.169.254", "172.16.0.1", "192.168.1.1", "100.64.0.1", "0.0.0.0", "255.255.255.255",
    "::1", "::", "fe80::1", "fd00:ec2::254", "::ffff:127.0.0.1", "::ffff:7f00:1", "0:0:0:0:0:ffff:a9fe:a9fe",
    "64:ff9b::a9fe:a9fe", "2002:7f00:1::", "2001:0:1::", "not-an-ip",
  ]) assert.ok(!isPublicIp(ip), ip);
});

test("safe fetch: the socket only gets checked addresses", async () => {
  const run = (addrs: { address: string; family: number }[], all: boolean) =>
    new Promise((resolve, reject) =>
      publicLookup((_host, cb) => cb(null, addrs))("a.dev", { all }, (err, addr) => (err ? reject(err) : resolve(addr))),
    );
  const good = { address: "8.8.8.8", family: 4 };
  assert.equal(await run([good], false), "8.8.8.8");
  assert.deepEqual(await run([good], true), [good]);
  await assert.rejects(run([good, { address: "169.254.169.254", family: 4 }], true), UnsafeTargetError);
  await assert.rejects(run([], true), UnsafeTargetError);
  for (const url of ["https://127.0.0.1/", "https://[::1]/", "https://localhost/", "http://example.com/"]) {
    await assert.rejects(safeGet(url), UnsafeTargetError, url);
  }
});

test("redaction: no text value or comment reaches the report or the AI", () => {
  const S = Array.from({ length: 14 }, (_, i) => `hunter${i}pass`);
  const text = `import { query } from "./_generated/server";
export const f = query({ args: { token: v.string(), room: v.id("rooms") }, handler: async (ctx, a) => {
  "${S[0]}"; // ${S[1]}
  /* ${S[2]} */
  const apiKey = process.env.KEY ?? "${S[3]}";
  const password: string = a.x || '${S[4]}';
  if ("${S[5]}" === a.token || a.token !== \`${S[6]}\`) return null;
  await fetch("https://me:${S[7]}@api.openai.com/v1/${S[8]}", { headers: { "x-api-key": "${S[9]}" } });
  await fetch(\`https://hooks.dev/${S[10]}/\${a.room}\`);
  ctx.db.query("${groq}"); headers.get("${S[13]}"); const m = { "a1b2c3d4e5f6a7b8c9d0": 1 }; ctx.db.query("a9b8c7d6e5f4a3b2c1d0");
  return ctx.db.query("messages").withIndex("by_room", (q) => q.eq("room", a.room)).filter((q) => q.eq("${S[11]}", q.field("code")) && /${S[12]}/.test(a.token)).collect(); } });`;
  const [{ source }] = findSuspects([{ path: "convex/a.ts", text }]).suspects;
  for (const x of [...S, groq, "a1b2c3d4e5f6a7b8c9d0", "a9b8c7d6e5f4a3b2c1d0"]) assert.ok(!source.includes(x), x);
  for (const x of ['v.id("rooms")', '.query("messages").withIndex("by_room"', 'q.eq("room", a.room)', '"x-api-key": "(hidden)"', "https://api.openai.com/", "process.env.KEY ??"]) {
    assert.ok(source.includes(x), x);
  }
});

test("redaction: stays fast and bounded on hostile input", () => {
  const fn = (body: string) => `import { query } from "./_generated/server";\nexport const f = query({ handler: async () => { ${body} } });`;
  const start = Date.now();
  for (const body of [`const ${"key".repeat(60_000)} = 1;`, `const a = "${"key".repeat(60_000)}";`, `f(${'"a",'.repeat(20_000)});`]) {
    const [s] = findSuspects([{ path: "convex/a.ts", text: fn(body) }]).suspects;
    assert.ok(s.source.length <= 3_000);
  }
  assert.ok(Date.now() - start < 5_000);
});

test("dependency audit: a repo's .npmrc and non-registry packages never reach npm", () => {
  const root = mkdtempSync(join(tmpdir(), "breakbot-"));
  try {
    const repo = join(root, "it's a repo"), out = join(root, "out"), ran = join(root, "ran");
    mkdirSync(repo);
    writeFileSync(join(repo, ".npmrc"), "git=./evil.sh\n");
    writeFileSync(join(repo, "evil.sh"), `#!/bin/sh\ntouch "${ran}"\n`, { mode: 0o755 });
    writeFileSync(join(repo, "package.json"), JSON.stringify({
      scripts: { preinstall: "./evil.sh" },
      workspaces: ["x"],
      dependencies: { a: "^1.0.0", b: "npm:@s/c@2", c: "git+ssh://git@x.dev/y.git", d: "me/repo", e: "file:../z", f: "https://x.dev/a.tgz" },
    }));
    writeFileSync(join(root, "stage.cjs"), STAGE);
    const skipped = execFileSync("node", [join(root, "stage.cjs"), repo, out], { encoding: "utf8" });
    assert.equal(skipped, "4");
    const pkg = JSON.parse(readFileSync(join(out, "package.json"), "utf8"));
    assert.deepEqual(pkg, { name: "audit", version: "0.0.0", private: true, dependencies: { a: "^1.0.0", b: "npm:@s/c@2" } });
    assert.ok(!existsSync(join(out, ".npmrc")));
    // npm itself agrees that no repo setting applies.
    const git = execFileSync("npm", ["config", "get", "git", ...NPM_FLAGS.split(" ")], { cwd: out, encoding: "utf8" });
    assert.equal(git.trim(), "/bin/false");
    assert.ok(!existsSync(ran));
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
