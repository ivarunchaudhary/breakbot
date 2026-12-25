import { maskSecret, type Severity } from "../score";
import type { NewFinding } from "./types";

type Rule = { name: string; re: RegExp; severity: Severity; rotate: string };

// Only formats that are secret by design. Publishable keys (Stripe pk_, Supabase anon,
// Sentry DSNs, Convex URLs, Firebase web keys) are meant to be public and are left out.
const RULES: Rule[] = [
  { name: "OpenRouter API key", re: /\bsk-or-v1-[a-f0-9]{40,}/g, severity: "critical", rotate: "OpenRouter" },
  { name: "Anthropic API key", re: /\bsk-ant-[A-Za-z0-9_-]{24,}/g, severity: "critical", rotate: "Anthropic" },
  { name: "OpenAI API key", re: /\bsk-(?:proj|svcacct|admin)-[A-Za-z0-9_-]{24,}|\bsk-[A-Za-z0-9]{40,}\b/g, severity: "critical", rotate: "OpenAI" },
  { name: "Groq API key", re: /\bgsk_[A-Za-z0-9]{40,}/g, severity: "critical", rotate: "Groq" },
  { name: "Live secret key (Stripe or WorkOS)", re: /\b(?:sk|rk)_live_[A-Za-z0-9]{16,}/g, severity: "critical", rotate: "the Stripe or WorkOS dashboard" },
  { name: "Test secret key (Stripe or WorkOS)", re: /\b(?:sk|rk)_test_[A-Za-z0-9]{16,}/g, severity: "medium", rotate: "the Stripe or WorkOS dashboard" },
  { name: "AWS access key ID", re: /\b(?:AKIA|ASIA)[A-Z0-9]{16}\b/g, severity: "high", rotate: "AWS IAM" },
  { name: "GitHub token", re: /\b(?:gh[pousr]_[A-Za-z0-9]{36,}|github_pat_[A-Za-z0-9_]{60,})/g, severity: "critical", rotate: "GitHub" },
  { name: "Slack token", re: /\bxox[abpr]-[A-Za-z0-9-]{20,}/g, severity: "critical", rotate: "Slack" },
  { name: "SendGrid API key", re: /\bSG\.[A-Za-z0-9_-]{20,24}\.[A-Za-z0-9_-]{40,45}/g, severity: "critical", rotate: "SendGrid" },
  { name: "Resend API key", re: /\bre_[A-Za-z0-9]{8,}_[A-Za-z0-9]{20,}/g, severity: "critical", rotate: "Resend" },
  { name: "Firecrawl API key", re: /\bfc-[a-f0-9]{32}\b/g, severity: "critical", rotate: "Firecrawl" },
  { name: "Daytona API key", re: /\bdtn_[a-f0-9]{48,}/g, severity: "critical", rotate: "Daytona" },
  { name: "Private key", re: /-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----[A-Za-z0-9+/=\\\s]{40,}/g, severity: "critical", rotate: "the service that issued it" },
];

const JWT = /\beyJ[A-Za-z0-9_-]{10,}\.eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/g;

/** A Supabase service_role JWT bypasses row-level security; the anon one is public by design. */
function isServiceRoleJwt(jwt: string): boolean {
  try {
    const b64 = jwt.split(".")[1].replace(/-/g, "+").replace(/_/g, "/");
    return JSON.parse(atob(b64)).role === "service_role";
  } catch {
    return false;
  }
}

/** Docs-style placeholders such as sk-xxxxxxxx or ghp_0000… are not real leaks. */
function isPlaceholder(s: string): boolean {
  const tail = s.slice(-20).toLowerCase();
  return new Set(tail).size <= 4 || /your|example|placeholder/i.test(s);
}

/** Find secrets in one text file. `seen` de-duplicates across files; it holds raw values, so never log it. */
export function scanSecrets(text: string, source: string, seen: Set<string> = new Set()): NewFinding[] {
  const out: NewFinding[] = [];
  const hit = (raw: string, name: string, severity: Severity, rotate: string) => {
    if (seen.has(raw) || isPlaceholder(raw)) return;
    seen.add(raw);
    out.push({
      checkId: "secrets",
      severity,
      title: `${name} is public`,
      description: `Anyone who opens this file can read and use this ${name}.`,
      evidence: `${maskSecret(raw)} in ${source}`,
      reproSteps: [`Open ${source}`, `Search for "${raw.slice(0, 6)}"`],
      fix: `Revoke this key in ${rotate} now: it has already been exposed, so removing it from the code is not enough. Then move the new key to a server-side environment variable and call the API from the backend.`,
    });
  };
  for (const r of RULES) for (const m of text.matchAll(r.re)) hit(m[0], r.name, r.severity, r.rotate);
  for (const m of text.matchAll(JWT)) {
    if (isServiceRoleJwt(m[0])) hit(m[0], "Supabase service_role key", "critical", "Supabase");
  }
  return out;
}

const HIDDEN = "(hidden)";

/** Mask anything that looks like a credential in source code before it is stored or sent to an AI model. */
export function redactSecrets(text: string): string {
  let out = text;
  for (const r of RULES) out = out.replace(r.re, (m) => maskSecret(m));
  return out
    .replace(JWT, (m) => maskSecret(m))
    // const apiKey = "…", { password: "…" }, token !== "…"
    .replace(
      /([\w$]*(?:key|secret|token|passw(?:or)?d|credential|auth)[\w$]*["'`\]]?\s*(?::|[=!]=*)\s*)(["'`])(?:(?!\2)[^\\\n]|\\.){6,}\2/gi,
      `$1$2${HIDDEN}$2`,
    )
    .replace(/\b(Bearer|Basic)\s+[A-Za-z0-9._~+/=-]{8,}/g, `$1 ${HIDDEN}`)
    .replace(/(:\/\/[^\s:/@"'`]*:)[^\s@"'`]+@/g, `$1${HIDDEN}@`)
    // Any other long random-looking literal
    .replace(/(["'`])(?=[^"'`]*\d)(?=[^"'`]*[A-Za-z])[A-Za-z0-9_+/=-]{32,}\1/g, `$1${HIDDEN}$1`);
}
