import { httpRouter } from "convex/server";
import { httpAction } from "./_generated/server";

// Deliberately vulnerable. Every value below is fake.
// The fake key is joined at runtime so GitHub's secret scanner does not flag this file.
const FAKE_KEY = ["sk", "live", "4eC39HqLyjWDarjtT1zdp7dcFAKE"].join("_");

const http = httpRouter();
const serve = (path: string, type: string, body: () => string, headers: Record<string, string> = {}) =>
  http.route({
    path,
    method: "GET",
    handler: httpAction(async () => new Response(body(), { headers: { "content-type": type, ...headers } })),
  });

const html = () => `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>QuickNotes</title>
<style>body{font:16px system-ui;max-width:40rem;margin:3rem auto;padding:0 1rem}li{margin:.5rem 0}small{color:#666}</style></head>
<body><h1>QuickNotes</h1><p><small>BreakBot demo target. Vulnerable on purpose, with fake data only.</small></p>
<ul id="notes"></ul><script src="/assets/app.js"></script></body></html>`;

const source = () => `// TODO: move this to the server before launch
const STRIPE_KEY = "${FAKE_KEY}";
async function load() {
  const res = await fetch("${process.env.CONVEX_CLOUD_URL}/api/query", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ path: "notes:listAll", args: {}, format: "json" }),
  });
  const { value } = await res.json();
  for (const n of value) {
    const li = document.createElement("li");
    li.textContent = n.title;
    document.getElementById("notes").append(li);
  }
}
load();
`;

serve("/", "text/html; charset=utf-8", html, { "set-cookie": "session_id=demo-not-a-real-session; Path=/" });
serve("/assets/app.js", "text/javascript", () => `${source()}//# sourceMappingURL=app.js.map`);
serve("/assets/app.js.map", "application/json", () =>
  JSON.stringify({ version: 3, sources: ["src/app.ts"], sourcesContent: [source()], names: [], mappings: "" }),
);
serve("/.env", "text/plain", () => `STRIPE_SECRET_KEY=${FAKE_KEY}\nDATABASE_PASSWORD=fake-password\n`);
serve("/.well-known/breakbot-verify.txt", "text/plain", () => process.env.BREAKBOT_VERIFY ?? "");

export default http;
