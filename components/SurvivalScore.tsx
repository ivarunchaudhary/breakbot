import { badge } from "@/convex/lib/score";

export function SurvivalScore({ score }: { score: number }) {
  const b = badge(score);
  const color = score >= 80 ? "text-emerald-300" : score >= 50 ? "text-amber-300" : "text-red-400";
  return (
    <div className="text-right shrink-0">
      <div className={`text-5xl font-semibold tabular-nums ${color}`}>{score}</div>
      <div className="text-sm text-white/60">
        {b.emoji} {b.label}
      </div>
    </div>
  );
}
