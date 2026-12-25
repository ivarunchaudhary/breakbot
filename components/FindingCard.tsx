import type { Doc } from "@/convex/_generated/dataModel";

const SEVERITY_STYLE = {
  critical: "bg-red-500/20 text-red-300",
  high: "bg-orange-500/20 text-orange-300",
  medium: "bg-amber-500/20 text-amber-300",
  low: "bg-sky-500/20 text-sky-300",
} as const;

export function FindingCard({ finding: f }: { finding: Doc<"findings"> }) {
  return (
    <details className="rounded-lg border border-white/10 p-4 group">
      <summary className="flex items-center gap-3 cursor-pointer list-none">
        <span className={`text-xs uppercase rounded px-2 py-0.5 ${SEVERITY_STYLE[f.severity]}`}>
          {f.severity}
        </span>
        <span className="font-medium">{f.title}</span>
        <span className="ml-auto text-xs text-white/40">{f.checkId}</span>
      </summary>
      <div className="mt-4 space-y-3 text-sm">
        <p className="text-white/80">{f.description}</p>
        <div>
          <div className="text-white/50 mb-1">Evidence</div>
          <pre className="font-mono text-xs bg-black/40 rounded p-2 whitespace-pre-wrap break-all">{f.evidence}</pre>
        </div>
        {f.reproSteps.length > 0 && (
          <div>
            <div className="text-white/50 mb-1">Reproduce</div>
            <ol className="list-decimal list-inside space-y-0.5">
              {f.reproSteps.map((s, i) => <li key={i}>{s}</li>)}
            </ol>
          </div>
        )}
        <div>
          <div className="text-white/50 mb-1">Fix</div>
          <p className="whitespace-pre-line">{f.fix}</p>
        </div>
      </div>
    </details>
  );
}
