"use node";

import { lookup as dnsLookup, type LookupAddress } from "node:dns";
import { request } from "node:https";
import { BlockList, isIP, type LookupFunction } from "node:net";
import { isBlockedHostname } from "../lib/url";

// The only way BreakBot code should touch a user-supplied URL.
// - GET only, no redirects followed, short timeout, capped body size.
// - The address is checked inside the socket's own DNS lookup, so the address we approve is
//   the address we connect to. DNS cannot change in between (rebinding).

const DEFAULT_TIMEOUT_MS = 10_000;
const DEFAULT_MAX_BYTES = 2_000_000;

export class UnsafeTargetError extends Error {}

const V4_BLOCKED = new BlockList();
for (const [net, bits] of [
  ["0.0.0.0", 8], ["10.0.0.0", 8], ["100.64.0.0", 10], ["127.0.0.0", 8],
  ["169.254.0.0", 16], // link-local and cloud metadata
  ["172.16.0.0", 12], ["192.0.0.0", 24], ["192.0.2.0", 24], ["192.88.99.0", 24], ["192.168.0.0", 16],
  ["198.18.0.0", 15], ["198.51.100.0", 24], ["203.0.113.0", 24],
  ["224.0.0.0", 3], // multicast and reserved
] as const) V4_BLOCKED.addSubnet(net, bits, "ipv4");

// Only global unicast is allowed. That already leaves out loopback, link-local, unique local,
// IPv4-mapped (::ffff:0:0/96) and NAT64 (64:ff9b::/96) addresses.
const V6_GLOBAL = new BlockList();
V6_GLOBAL.addSubnet("2000::", 3, "ipv6");
const V6_BLOCKED = new BlockList();
V6_BLOCKED.addSubnet("2001::", 23, "ipv6"); // Teredo and other special use
V6_BLOCKED.addSubnet("2001:db8::", 32, "ipv6"); // documentation
V6_BLOCKED.addSubnet("2002::", 16, "ipv6"); // 6to4 can embed a private IPv4 address
V6_BLOCKED.addSubnet("3fff::", 20, "ipv6"); // documentation

export function isPublicIp(ip: string): boolean {
  const version = isIP(ip);
  if (version === 4) return !V4_BLOCKED.check(ip, "ipv4");
  if (version === 6) return V6_GLOBAL.check(ip, "ipv6") && !V6_BLOCKED.check(ip, "ipv6");
  return false;
}

type Resolve = (host: string, cb: (err: Error | null, addrs: LookupAddress[]) => void) => void;
const resolveAll: Resolve = (host, cb) => dnsLookup(host, { all: true }, cb);

/** A DNS lookup for sockets that only ever hands back public addresses. */
export function publicLookup(resolve: Resolve = resolveAll): LookupFunction {
  return (host, options, callback) => {
    resolve(host, (err, addrs) => {
      if (err || addrs.length === 0 || !addrs.every((a) => isPublicIp(a.address))) {
        // One message for every case, so it can't be used to map internal DNS names.
        callback(new UnsafeTargetError(`Could not find a public server at ${host}.`), "", 0);
      } else if (options.all) {
        callback(null, addrs);
      } else {
        callback(null, addrs[0].address, addrs[0].family);
      }
    });
  };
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
  // Sockets skip the lookup for IP literals, so those are refused here.
  const host = u.hostname.toLowerCase();
  if (isBlockedHostname(host) || isIP(host)) throw new UnsafeTargetError(`Refusing to contact ${host}.`);

  const signal = AbortSignal.timeout(opts.timeoutMs ?? DEFAULT_TIMEOUT_MS);
  try {
    return await get(u, signal, opts.maxBytes ?? DEFAULT_MAX_BYTES);
  } catch (e) {
    if (e instanceof UnsafeTargetError) throw e;
    console.warn(`GET ${host} failed`, e);
    throw new Error(signal.aborted ? "the site took too long to respond." : "the connection failed.");
  }
}

function get(u: URL, signal: AbortSignal, maxBytes: number): Promise<SafeResponse> {
  return new Promise((resolve, reject) => {
    const req = request(
      u,
      {
        method: "GET",
        agent: false, // never reuse a connection
        lookup: publicLookup(),
        signal,
        headers: { "user-agent": "BreakBot/0.1 (+ownership-verified security scan)", "accept-encoding": "identity" },
      },
      (res) => {
        const headers = new Headers();
        for (let i = 0; i < res.rawHeaders.length; i += 2) headers.append(res.rawHeaders[i], res.rawHeaders[i + 1]);
        const status = res.statusCode ?? 0;
        const chunks: Buffer[] = [];
        let received = 0;
        const finish = (truncated: boolean) => {
          const location = headers.get("location");
          try {
            resolve({
              status,
              headers,
              body: Buffer.concat(chunks).toString("utf8"),
              truncated,
              redirectedTo: status >= 300 && status < 400 && location ? new URL(location, u).toString() : undefined,
            });
          } catch (e) {
            reject(e); // malformed Location header
          }
        };
        res.on("data", (chunk: Buffer) => {
          received += chunk.byteLength;
          if (received > maxBytes) {
            finish(true);
            res.destroy();
          } else {
            chunks.push(chunk);
          }
        });
        res.on("end", () => finish(false));
        res.on("error", reject);
      },
    );
    req.on("error", reject);
    req.end();
  });
}
