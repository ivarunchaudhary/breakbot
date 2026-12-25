import type { Severity } from "../score";
import type { NewFinding } from "./types";

const LEVEL: Record<string, Severity> = { critical: "critical", high: "high", moderate: "medium", low: "low" };
const RANK: Record<Severity, number> = { critical: 0, high: 1, medium: 2, low: 3 };
const MAX_FINDINGS = 10;

type Via = string | { title?: string; url?: string };
type Vuln = { name: string; severity: string; isDirect?: boolean; via?: Via[]; range?: string; fixAvailable?: unknown };

/** Turn `npm audit --json` output into findings. Throws if the audit itself failed. */
export function parseAudit(json: string, dir: string): NewFinding[] {
  const data = JSON.parse(json) as { vulnerabilities?: Record<string, Vuln>; error?: { summary?: string } };
  if (!data.vulnerabilities) throw new Error(data.error?.summary ?? "npm audit returned no result");

  return Object.values(data.vulnerabilities)
    // Packages that are only listed because they depend on a vulnerable one add noise.
    .filter((v) => LEVEL[v.severity] && v.via?.some((x) => typeof x === "object"))
    .map((v): NewFinding => {
      const advisories = v.via!.filter((x): x is { title?: string; url?: string } => typeof x === "object");
      return {
        checkId: "dependencies",
        severity: LEVEL[v.severity],
        title: `${v.name} has a known vulnerability`,
        description: advisories.map((a) => a.title).filter(Boolean).slice(0, 3).join("; ") || "Known security advisory.",
        evidence: [
          `${v.name} ${v.range ?? ""} (${v.isDirect ? "direct" : "indirect"} dependency)`,
          ...advisories.map((a) => a.url).filter(Boolean).slice(0, 3),
        ].join("\n"),
        reproSteps: [`cd ${dir}`, "npm audit"],
        fix: v.fixAvailable
          ? `Run \`npm audit fix\` or upgrade ${v.name}, then test your app.`
          : `No fixed version is available yet. Check whether you use the affected feature, or replace ${v.name}.`,
      };
    })
    .sort((a, b) => RANK[a.severity] - RANK[b.severity])
    .slice(0, MAX_FINDINGS);
}
