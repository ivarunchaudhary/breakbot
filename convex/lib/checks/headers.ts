import type { NewFinding } from "./types";

/** Check response headers of the home page. `cookies` are raw Set-Cookie values. */
export function checkHeaders(url: string, headers: Headers, cookies: string[]): NewFinding[] {
  const out: NewFinding[] = [];
  const repro = [`curl -sI ${url}`, "Look at the response headers"];
  const add = (f: Omit<NewFinding, "checkId" | "reproSteps">) =>
    out.push({ checkId: "headers", reproSteps: repro, ...f });

  const csp = headers.get("content-security-policy") ?? "";
  if (!csp) {
    add({
      severity: "medium",
      title: "No Content-Security-Policy",
      description: "If an attacker manages to inject a script, nothing stops the browser from running it.",
      evidence: "content-security-policy: (missing)",
      fix: "Send a Content-Security-Policy header. Start with Content-Security-Policy-Report-Only to see what it would block, then enforce it.",
    });
  }
  if (!headers.get("x-frame-options") && !/frame-ancestors/i.test(csp)) {
    add({
      severity: "medium",
      title: "Site can be framed (clickjacking)",
      description: "Another site can load yours in an invisible frame and trick signed-in users into clicking buttons.",
      evidence: "x-frame-options: (missing), no frame-ancestors in CSP",
      fix: "Send `X-Frame-Options: DENY`, or `frame-ancestors 'none'` in your CSP.",
    });
  }
  const maxAge = Number(/max-age=(\d+)/i.exec(headers.get("strict-transport-security") ?? "")?.[1] ?? 0);
  if (maxAge < 15_552_000) {
    add({
      severity: "low",
      title: maxAge ? "HSTS lifetime is too short" : "No HSTS header",
      description: "A visitor's first request can be downgraded to plain http on a hostile network.",
      evidence: `strict-transport-security: ${headers.get("strict-transport-security") ?? "(missing)"}`,
      fix: "Send `Strict-Transport-Security: max-age=31536000; includeSubDomains`.",
    });
  }
  if ((headers.get("x-content-type-options") ?? "").toLowerCase() !== "nosniff") {
    add({
      severity: "low",
      title: "No X-Content-Type-Options",
      description: "Browsers may guess file types, which can turn an uploaded file into a script.",
      evidence: `x-content-type-options: ${headers.get("x-content-type-options") ?? "(missing)"}`,
      fix: "Send `X-Content-Type-Options: nosniff`.",
    });
  }

  for (const c of cookies) {
    const [pair, ...attrs] = c.split(";").map((s) => s.trim());
    const name = pair.split("=")[0];
    if (!/sess|auth|token|sid|jwt/i.test(name) || /csrf|xsrf/i.test(name)) continue;
    const has = (a: string) => attrs.some((x) => x.toLowerCase().split("=")[0] === a);
    const missing = [!has("httponly") && "HttpOnly", !has("secure") && "Secure", !has("samesite") && "SameSite"].filter(Boolean);
    if (missing.length === 0) continue;
    add({
      severity: has("httponly") && has("secure") ? "low" : "medium",
      title: `Session cookie "${name}" is missing ${missing.join(", ")}`,
      description: "Weak cookie flags make it easier to steal or misuse a signed-in session.",
      evidence: `set-cookie: ${name}=(hidden); ${attrs.join("; ")}`,
      fix: "Set the cookie with `HttpOnly; Secure; SameSite=Lax`.",
    });
  }
  return out;
}
