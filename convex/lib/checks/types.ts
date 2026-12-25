import type { Severity } from "../score";

export type NewFinding = {
  checkId: "secrets" | "exposedFiles" | "headers" | "convexAuth" | "dependencies";
  severity: Severity;
  title: string;
  description: string;
  evidence: string; // always masked
  reproSteps: string[];
  fix: string;
};
