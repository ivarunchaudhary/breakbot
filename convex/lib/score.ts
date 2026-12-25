export type Severity = "critical" | "high" | "medium" | "low";

export const PENALTY: Record<Severity, number> = { critical: 25, high: 15, medium: 7, low: 2 };

// Cap how much one check can cost, so e.g. six missing headers don't
// outweigh a real leaked key.
const PER_CHECK_CAP = 40;

export function survivalScore(findings: { severity: Severity; checkId: string }[]): number {
  const perCheck = new Map<string, number>();
  for (const f of findings) {
    perCheck.set(f.checkId, (perCheck.get(f.checkId) ?? 0) + PENALTY[f.severity]);
  }
  let total = 0;
  for (const p of perCheck.values()) total += Math.min(p, PER_CHECK_CAP);
  return Math.max(0, 100 - total);
}

export function badge(score: number): { label: string; emoji: string } {
  if (score >= 80) return { label: "Survived BreakBot", emoji: "🛡️" };
  if (score >= 50) return { label: "Wounded", emoji: "⚠️" };
  return { label: "Broken", emoji: "💀" };
}

/** Mask a secret for display: "sk-abc…xyz". Never store or log the raw value. */
export function maskSecret(s: string): string {
  if (s.length <= 10) return `${s.slice(0, 2)}…`;
  return `${s.slice(0, 6)}…${s.slice(-3)}`;
}
