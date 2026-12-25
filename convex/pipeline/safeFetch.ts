"use node";

import { lookup } from "node:dns/promises";
import { isIP } from "node:net";
import { isBlockedHostname } from "../lib/url";

// The only way BreakBot code should touch a user-supplied URL.
// - GET only, no redirects followed, short timeout, capped body size.
// - Refuses hosts that resolve to private / loopback / link-local / metadata IPs (SSRF).
// Known gap: DNS can change between our lookup and fetch's own lookup (rebinding).
// Acceptable for the MVP; closing it needs a custom dispatcher that pins the IP.

const DEFAULT_TIMEOUT_MS = 10_000;
const DEFAULT_MAX_BYTES = 2_000_000;

export class UnsafeTargetError extends Error {}

export function isPrivateIp(ip: string): boolean {
  if (isIP(ip) === 4) {
    const [a, b] = ip.split(".").map(Number);
    return (
      a === 0 ||
      a === 10 ||
      a === 127 ||
      (a === 100 && b >= 64 && b <= 127) || // CGNAT
      (a === 169 && b === 254) || // link-local + cloud metadata
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 0) ||
      (a === 192 && b === 168) ||
      (a === 198 && (b === 18 || b === 19)) ||
      a >= 224 // multicast + reserved
    );
  }
  const v = ip.toLowerCase();
  if (v.startsWith("::ffff:")) return isPrivateIp(v.slice(7));
  return (
    v === "::" ||
    v === "::1" ||
    v.startsWith("fc") ||
    v.startsWith("fd") || // unique local
    v.startsWith("fe8") ||
    v.startsWith("fe9") ||
    v.startsWith("fea") ||
    v.startsWith("feb") || // link-local fe80::/10
    v.startsWith("ff") // multicast
  );
}

export async function assertPublicHost(hostname: string): Promise<void> {
  const host = hostname.toLowerCase();
  if (isBlockedHostname(host)) throw new UnsafeTargetError(`Refusing to contact ${host}.`);
  let addrs: { address: string }[];
  try {
    addrs = await lookup(host, { all: true });
  } catch {
    throw new UnsafeTargetError(`Could not resolve ${host}.`);
  }
  if (addrs.length === 0 || addrs.some((a) => isPrivateIp(a.address))) {
    throw new UnsafeTargetError(`${host} resolves to a private address.`);
  }
}

export type SafeResponse = {
  status: number;
  headers: Headers;
  body: string;
  truncated: boolean;
  redirectedTo?: string;
};

export async function safeGet(
  url: string,
  opts: { timeoutMs?: number; maxBytes?: number } = {},
): Promise<SafeResponse> {
  const u = new URL(url);
  if (u.protocol !== "https:") throw new UnsafeTargetError("Only https URLs are fetched.");
  await assertPublicHost(u.hostname);

  const res = await fetch(u, {
    method: "GET",
    redirect: "manual",
    signal: AbortSignal.timeout(opts.timeoutMs ?? DEFAULT_TIMEOUT_MS),
    headers: { "user-agent": "BreakBot/0.1 (+ownership-verified security scan)" },
  });

  const maxBytes = opts.maxBytes ?? DEFAULT_MAX_BYTES;
  let body = "";
  let truncated = false;
  if (res.body) {
    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let received = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      received += value.byteLength;
      if (received > maxBytes) {
        truncated = true;
        await reader.cancel();
        break;
      }
      body += decoder.decode(value, { stream: true });
    }
    body += decoder.decode();
  }

  const location = res.headers.get("location");
  return {
    status: res.status,
    headers: res.headers,
    body,
    truncated,
    redirectedTo:
      res.status >= 300 && res.status < 400 && location ? new URL(location, u).toString() : undefined,
  };
}
