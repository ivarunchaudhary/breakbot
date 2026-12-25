"use client";

import { useParams } from "next/navigation";
import { useQuery } from "convex/react";
import { api } from "@/convex/_generated/api";
import type { Id } from "@/convex/_generated/dataModel";
import { ScanLog } from "@/components/ScanLog";
import { FindingCard } from "@/components/FindingCard";
import { SurvivalScore } from "@/components/SurvivalScore";

export default function ScanPage() {
  const { id } = useParams<{ id: string }>();
  const scanId = id as Id<"scans">;
  const scan = useQuery(api.scans.get, { scanId });
  const events = useQuery(api.scans.events, { scanId });
  const findings = useQuery(api.findings.listForScan, { scanId });

  if (scan === undefined) return <p className="text-white/50">Loading…</p>;
  if (scan === null) return <p>Scan not found, or you don&apos;t have access to it.</p>;

  const running = scan.status === "queued" || scan.status === "running";

  return (
    <div className="space-y-8">
      <div className="flex items-start justify-between gap-6">
        <div>
          <div className="text-sm text-white/50">
            {scan.isDemo ? "Demo scan" : "Scan"} · {new Date(scan.startedAt).toLocaleString()}
          </div>
          <h1 className="text-2xl font-semibold break-all">{scan.siteUrl}</h1>
          <div className="mt-1 text-sm">
            Status: <span className="font-medium">{scan.status}</span>
            {running && scan.stage && <span className="text-white/60"> · {scan.stage}</span>}
          </div>
          {scan.error && <div className="mt-1 text-sm text-red-400">{scan.error}</div>}
        </div>
        {scan.survivalScore !== undefined && <SurvivalScore score={scan.survivalScore} />}
      </div>

      {scan.summary && <p className="text-white/80 whitespace-pre-line">{scan.summary}</p>}

      {scan.skipped && scan.skipped.length > 0 && (
        <p className="rounded-md bg-amber-500/10 p-3 text-sm text-amber-200">
          Not checked in this scan: {scan.skipped.join(", ")}. The score only covers what ran.
        </p>
      )}

      {findings && findings.length > 0 && (
        <section className="space-y-3">
          <h2 className="text-sm uppercase tracking-wider text-white/50">
            Findings ({findings.length})
          </h2>
          {findings.map((f) => <FindingCard key={f._id} finding={f} />)}
        </section>
      )}

      <section className="space-y-3">
        <h2 className="text-sm uppercase tracking-wider text-white/50">Live log</h2>
        <ScanLog events={events ?? []} running={running} />
      </section>
    </div>
  );
}
