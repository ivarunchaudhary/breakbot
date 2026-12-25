// Pure URL helpers (no Node APIs) shared by mutations and actions.
// DNS-level checks (private IPs) live in pipeline/safeFetch.ts, which runs in Node.

/** People paste "example.com" as often as "https://example.com". */
function withScheme(input: string): string {
  const s = input.trim();
  return /^[a-z][a-z0-9+.-]*:\/\//i.test(s) ? s : `https://${s}`;
}

export function isGitHubUrl(input: string): boolean {
  return /^(?:https?:\/\/)?(?:www\.)?github\.com(?:\/|$)/i.test(input.trim());
}

/** One input box for both: a GitHub link is a repo, anything else is a website. */
export function parseTarget(input: string): { url?: string; repoUrl?: string } {
  return isGitHubUrl(input) ? { repoUrl: normalizeRepoUrl(input) } : { url: normalizeSiteUrl(input) };
}

export const VERIFY_FILE = ".well-known/breakbot-verify.txt";

/** GitHub's "new file" page with the name and contents already filled in. */
export function verifyFileOnGitHub(repoUrl: string, branch: string, folder: string, token: string): string {
  const filename = folder ? `${folder}/${VERIFY_FILE}` : VERIFY_FILE;
  const ref = branch.split("/").map(encodeURIComponent).join("/");
  return `${repoUrl}/new/${ref}?${new URLSearchParams({ filename, value: token })}`;
}

/** Folder whose files are served from the site's root, guessed from the repo's top-level names. */
export function publicFolder(names: string[]): string {
  if (names.includes("public")) return "public";
  if (names.some((n) => /^svelte\.config\./.test(n))) return "static";
  if (names.includes("index.html") && !names.includes("package.json")) return "";
  return "public";
}

/** Normalize a user-entered site URL to a bare https origin, or throw a user-facing error. */
export function normalizeSiteUrl(input: string): string {
  let u: URL;
  try {
    u = new URL(withScheme(input));
  } catch {
    throw new Error("Enter a website or GitHub link, like example.com");
  }
  if (u.protocol !== "https:") throw new Error("Only https:// sites can be scanned.");
  if (u.username || u.password) throw new Error("URLs with credentials are not allowed.");
  if (u.port && u.port !== "443") throw new Error("Only the default https port (443) is supported.");
  const host = u.hostname.toLowerCase().replace(/\.$/, "");
  if (isBlockedHostname(host)) {
    throw new Error("Use a public domain name (no IP addresses, localhost or internal hosts).");
  }
  return `https://${host}`;
}

/** Reject hostnames that can never be a legitimate public scan target. */
export function isBlockedHostname(host: string): boolean {
  if (!host.includes(".")) return true; // "localhost", single-label intranet names
  if (/^\d+\.\d+\.\d+\.\d+$/.test(host)) return true; // IPv4 literal (WHATWG URL normalizes 0x7f.1 etc. to this)
  if (host.startsWith("[")) return true; // IPv6 literal
  return [".localhost", ".local", ".internal", ".lan", ".home.arpa"].some((s) =>
    host.endsWith(s),
  );
}

/** Normalize a GitHub repo URL to https://github.com/owner/repo, or throw. */
export function normalizeRepoUrl(input: string): string {
  let u: URL;
  try {
    u = new URL(withScheme(input).replace(/^http:/i, "https:"));
  } catch {
    throw new Error("Enter a GitHub URL, like https://github.com/owner/repo");
  }
  if (u.protocol !== "https:" || u.hostname.toLowerCase().replace(/^www\./, "") !== "github.com") {
    throw new Error("Only public https://github.com repositories are supported for now.");
  }
  const parts = u.pathname.replace(/\.git$/, "").split("/").filter(Boolean);
  const valid = /^[A-Za-z0-9_.-]+$/;
  if (parts.length < 2 || !valid.test(parts[0]) || !valid.test(parts[1])) {
    throw new Error("Enter a GitHub URL, like https://github.com/owner/repo");
  }
  return `https://github.com/${parts[0]}/${parts[1]}`;
}

/** True if `candidate` is on exactly the same origin as the verified site. */
export function isSameOrigin(siteUrl: string, candidate: string): boolean {
  try {
    return new URL(candidate).origin === new URL(siteUrl).origin;
  } catch {
    return false;
  }
}
