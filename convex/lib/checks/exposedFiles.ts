import type { NewFinding } from "./types";

export const PROBE_PATHS = ["/.env", "/.env.local", "/.env.production", "/.git/config", "/.git/HEAD"] as const;

/** Many apps answer every path with index.html and status 200, so the body has to look right too. */
export function classifyExposed(origin: string, path: string, status: number, body: string): NewFinding | null {
  if (status !== 200 || /^\s*<(?:!doctype|html|\?xml)/i.test(body)) return null;
  const url = origin + path;

  if (path.startsWith("/.env")) {
    const names = [...body.matchAll(/^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=/gm)].map((m) => m[1]);
    if (names.length === 0) return null;
    return {
      checkId: "exposedFiles",
      severity: "critical",
      title: `${path} can be downloaded by anyone`,
      description: "Your environment file is public, including every password and API key in it.",
      evidence: `Variable names found (values hidden): ${names.slice(0, 10).join(", ")}${names.length > 10 ? "…" : ""}`,
      reproSteps: [`curl -s ${url}`],
      fix: "Remove the file from the deployed output, block dotfiles on your host, and replace every key that was in it.",
    };
  }
  const isGit = path === "/.git/config" ? /^\s*\[core\]/m.test(body) : /^(?:ref: refs\/|[a-f0-9]{40}\s*$)/.test(body);
  if (!isGit) return null;
  return {
    checkId: "exposedFiles",
    severity: "high",
    title: "Git repository is public on the live site",
    description: "An attacker can rebuild your full source code and its history from the exposed .git folder.",
    evidence: `${path} returned a real git file`,
    reproSteps: [`curl -s ${url}`],
    fix: "Do not deploy the .git folder, and block requests to dotfiles on your host.",
  };
}

/** Returns the original source paths if `body` is a source map that embeds source code. */
export function sourceMapSources(body: string): string[] | null {
  // Large maps are cut off by the download cap, so a strict JSON parse is not enough.
  if (!/^\s*(?:\)\]\}'[^\n]*\n)?\s*\{/.test(body) || !/"version"\s*:\s*3\b/.test(body)) return null;
  if (!/"sourcesContent"\s*:\s*\[\s*"/.test(body)) return null;
  const list = /"sources"\s*:\s*\[([^\]]*)\]/.exec(body)?.[1] ?? "";
  return [...list.matchAll(/"((?:[^"\\]|\\.)*)"/g)].map((m) => m[1]);
}

export function sourceMapFinding(maps: { url: string; sources: string[] }[]): NewFinding | null {
  if (maps.length === 0) return null;
  const sources = maps.flatMap((m) => m.sources).filter((s) => !s.includes("node_modules"));
  return {
    checkId: "exposedFiles",
    severity: "medium",
    title: "Source maps are public",
    description: "Anyone can read your original, unminified source code, including comments.",
    evidence: `${maps[0].url}${sources.length ? `\nContains: ${sources.slice(0, 5).join(", ")}` : ""}`,
    reproSteps: [`curl -s ${maps[0].url}`, 'Read the "sourcesContent" field'],
    fix: "Turn off production source maps, or upload them to your error tracker and delete them before deploying.",
  };
}
