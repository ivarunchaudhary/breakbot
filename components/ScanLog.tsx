import type { Doc } from "@/convex/_generated/dataModel";

const LEVEL_STYLE = {
  info: "text-white/70",
  warn: "text-amber-300",
  hit: "text-red-400 font-medium",
} as const;

export function ScanLog({ events, running }: { events: Doc<"scanEvents">[]; running: boolean }) {
  return (
    <div className="rounded-lg border border-white/10 bg-black/40 p-4 font-mono text-xs space-y-1 max-h-96 overflow-y-auto">
      {events.length === 0 && <div className="text-white/40">Waiting for events…</div>}
      {events.map((e) => (
        <div key={e._id} className="flex gap-3">
          <span className="text-white/30 shrink-0">{new Date(e.ts).toLocaleTimeString()}</span>
          <span className={LEVEL_STYLE[e.level]}>{e.message}</span>
        </div>
      ))}
      {running && <div className="text-white/40 animate-pulse motion-reduce:animate-none">▍</div>}
    </div>
  );
}
