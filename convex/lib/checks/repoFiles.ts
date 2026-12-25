import type { SourceFile } from "./convexAuth";
import { scanSecrets } from "./secrets";
import type { NewFinding } from "./types";

const SECRET_NAME = /KEY|SECRET|TOKEN|PASSWORD|PASSWD|PRIVATE|DATABASE_URL/i;
const PUBLIC_NAME = /^(?:NEXT_PUBLIC_|VITE_|PUBLIC_|REACT_APP_|EXPO_PUBLIC_)|PUBLISHABLE|PUBLIC_KEY/i;

/** Names of real-looking secrets in a committed env file. Values are never returned. */
function envSecretNames(text: string): string[] {
  return [...text.matchAll(/^[ \t]*(?:export[ \t]+)?([A-Za-z_]\w*)[ \t]*=[ \t]*["']?([^\s"'#]*)/gm)]
    .filter(([, name, value]) => SECRET_NAME.test(name) && !PUBLIC_NAME.test(name) && value.length >= 6)
    .filter(([, , value]) => !/your|example|placeholder|changeme|xxx|^<|\.\.\./i.test(value))
    .map(([, name]) => name);
}

/** Secrets committed to the repository itself. */
export function checkRepoFiles(files: SourceFile[]): NewFinding[] {
  const out: NewFinding[] = [];
  const seen = new Set<string>();
  for (const { path, text } of files) {
    const base = path.split("/").pop()!;
    if (/^\.env(?:\.|$)/.test(base)) {
      if (/example|sample|template|dist/i.test(base)) continue;
      const names = envSecretNames(text);
      if (names.length === 0) continue;
      out.push({
        checkId: "exposedFiles",
        severity: "critical",
        title: `${path} is saved in your GitHub repo`,
        description: "This file holds passwords or API keys, and anyone who can see the repo can read them.",
        evidence: `Names found (values hidden): ${names.slice(0, 10).join(", ")}${names.length > 10 ? "…" : ""}`,
        reproSteps: [`Open ${path} in the GitHub repo`],
        fix: `Replace every key in this file with a new one, because the old ones stay in the repo's history. Then run \`git rm --cached ${path}\` and add it to .gitignore.`,
      });
      continue;
    }
    out.push(...scanSecrets(text, path, seen));
  }
  return out;
}
