import { parse } from "@babel/parser";
import type { File as BabelFile, Node } from "@babel/types";
import { maskKnownKeys } from "./secrets";

export type SourceFile = { path: string; text: string }; // path relative to the repo root
export type Suspect = { id: string; kind: "query" | "mutation" | "action"; path: string; line: number; source: string };
export type ConvexScan = { publicCount: number; suspects: Suspect[]; unparsed: string[] };

const MAX_SOURCE = 3_000;
// Calls that establish who the caller is: Convex core, Convex Auth, Better Auth, WorkOS component.
const AUTH_CALLS = new Set(["getUserIdentity", "getAuthUserId", "getAuthSessionId", "getAuthUser", "safeGetAuthUser"]);

function children(node: Node): Node[] {
  const out: Node[] = [];
  for (const [key, val] of Object.entries(node)) {
    if (key === "loc" || key.endsWith("Comments") || key === "tokens" || key === "errors") continue;
    for (const x of Array.isArray(val) ? val : [val]) {
      if (x && typeof x === "object" && typeof (x as Node).type === "string") out.push(x as Node);
    }
  }
  return out;
}

function walk(node: Node, visit: (n: Node) => void) {
  const stack = [node];
  while (stack.length) {
    const n = stack.pop()!;
    visit(n);
    stack.push(...children(n));
  }
}

/** Names of everything called inside a node: `foo()` and `a.b.foo()` both give "foo". */
function calledNames(node: Node): Set<string> {
  const names = new Set<string>();
  walk(node, (n) => {
    if (n.type !== "CallExpression" && n.type !== "OptionalCallExpression") return;
    const c = n.callee;
    if (c.type === "Identifier") names.add(c.name);
    else if ((c.type === "MemberExpression" || c.type === "OptionalMemberExpression") && c.property.type === "Identifier") {
      names.add(c.property.name);
    }
  });
  return names;
}

// Calls whose first argument is a table, index or field name. The review needs those.
const DB_ARG = new Set(["query", "insert", "get", "patch", "replace", "delete", "normalizeId"]); // only on ctx.db
const NAME_ARG = new Set(["withIndex", "withSearchIndex", "field", "search"]);
const FIELD_ARG = new Set(["eq", "neq", "gt", "gte", "lt", "lte"]);

/** Short and not random-looking, like "by_channel" or "x-api-key". */
function isPlainName(node: Node | undefined): boolean {
  if (node?.type !== "StringLiteral" || !/^[A-Za-z_][\w.:-]{0,40}$/.test(node.value)) return false;
  return !(node.value.length >= 16 && /\d/.test(node.value));
}

/** True for `db` and `ctx.db`. */
function isDb(node: Node): boolean {
  if (node.type === "MemberExpression") return node.property.type === "Identifier" && node.property.name === "db";
  return node.type === "Identifier" && node.name === "db";
}

/**
 * Function source for the AI checker and the report. Any text value could be a credential, so all of
 * them are hidden, along with comments. Only table, index and field names and URL origins are kept.
 */
function redactSource(text: string, root: Node, comments: { start?: number | null; end?: number | null }[]): string {
  const keep = new Set<Node>();
  const edits: { start: number; end: number; with: string }[] = [];
  const hide = (value: string) => {
    try {
      const u = new URL(value);
      if (/^https?:$/.test(u.protocol)) return `${u.origin}/(hidden)`; // origin leaves out user:password@
    } catch {
      // not a URL
    }
    return "(hidden)";
  };
  walk(root, (n) => {
    if (n.type === "CallExpression" && n.callee.type === "MemberExpression" && n.callee.property.type === "Identifier") {
      const name = n.callee.property.name;
      const [first, second] = n.arguments;
      // q.eq("field", value) names a field, but q.eq("value", q.field("x")) does not.
      const target = n.callee.object;
      const named =
        NAME_ARG.has(name) ||
        (DB_ARG.has(name) && isDb(target)) ||
        (name === "id" && target.type === "Identifier" && target.name === "v") ||
        (FIELD_ARG.has(name) && second !== undefined && second.type !== "CallExpression");
      if (named && isPlainName(first)) keep.add(first);
    }
    if (n.type === "ObjectProperty" && !n.computed && isPlainName(n.key)) keep.add(n.key);
    if ((n.type === "StringLiteral" || n.type === "DirectiveLiteral") && !keep.has(n) && n.value !== "") {
      edits.push({ start: n.start!, end: n.end!, with: JSON.stringify(hide(n.value)) });
    }
    if (n.type === "TemplateElement" && n.value.raw.trim() !== "") {
      edits.push({ start: n.start!, end: n.end!, with: hide(n.value.raw) });
    }
    if (n.type === "RegExpLiteral") edits.push({ start: n.start!, end: n.end!, with: "/(hidden)/" });
  });
  for (const c of comments) {
    if (c.start! >= root.start! && c.end! <= root.end!) edits.push({ start: c.start!, end: c.end!, with: "" });
  }

  let out = "";
  let at = root.start!;
  for (const e of edits.sort((a, b) => a.start - b.start)) {
    if (e.start < at) continue; // already covered by a larger edit
    out += text.slice(at, e.start) + e.with;
    at = e.end;
    if (out.length > MAX_SOURCE) break;
  }
  if (out.length <= MAX_SOURCE) out += text.slice(at, Math.min(root.end!, at + MAX_SOURCE));
  // Backstop for the names that were kept. Bounded input, cut last so a key can't straddle the limit.
  return maskKnownKeys(out.slice(0, MAX_SOURCE + 300)).slice(0, MAX_SOURCE);
}

/**
 * Find public Convex functions that never check who is calling, directly or through a helper.
 * These are only suspects: some data is meant to be public, so the AI checker decides.
 */
export function findSuspects(files: SourceFile[]): ConvexScan {
  const parsed: { file: SourceFile; ast: BabelFile }[] = [];
  const unparsed: string[] = [];
  for (const file of files) {
    try {
      parsed.push({ file, ast: parse(file.text, { sourceType: "module", plugins: ["typescript", "jsx"] }) });
    } catch {
      try {
        parsed.push({ file, ast: parse(file.text, { sourceType: "module", plugins: ["typescript"] }) });
      } catch {
        unparsed.push(file.path);
      }
    }
  }

  // Helpers that check auth, followed through other helpers (requireOwner -> getUser -> getUserIdentity).
  const helpers = new Map<string, Set<string>>();
  for (const { ast } of parsed) {
    walk(ast.program, (n) => {
      if (n.type === "FunctionDeclaration" && n.id) helpers.set(n.id.name, calledNames(n.body));
      if (n.type === "VariableDeclarator" && n.id.type === "Identifier" && n.init) {
        const t = n.init.type;
        if (t === "ArrowFunctionExpression" || t === "FunctionExpression") helpers.set(n.id.name, calledNames(n.init));
      }
    });
  }
  const authNames = new Set(AUTH_CALLS);
  for (let grew = true; grew; ) {
    grew = false;
    for (const [name, calls] of helpers) {
      if (!authNames.has(name) && [...calls].some((c) => authNames.has(c))) {
        authNames.add(name);
        grew = true;
      }
    }
  }

  let publicCount = 0;
  const suspects: Suspect[] = [];
  for (const { file, ast } of parsed) {
    // Local name -> kind, so `import { query as q }` works and internalQuery is ignored.
    const builders = new Map<string, Suspect["kind"]>();
    for (const n of ast.program.body) {
      if (n.type !== "ImportDeclaration" || !/_generated\/server(?:\.js)?$/.test(n.source.value)) continue;
      for (const s of n.specifiers) {
        if (s.type !== "ImportSpecifier") continue;
        const imported = s.imported.type === "Identifier" ? s.imported.name : s.imported.value;
        if (imported === "query" || imported === "mutation" || imported === "action") builders.set(s.local.name, imported);
      }
    }

    const consider = (name: string, init: Node | null | undefined) => {
      if (init?.type !== "CallExpression" || init.callee.type !== "Identifier") return;
      const kind = builders.get(init.callee.name);
      if (!kind) return;
      publicCount++;
      if ([...calledNames(init)].some((c) => authNames.has(c))) return;
      const mod = file.path.replace(/^(?:.*\/)?convex\//, "").replace(/\.[jt]sx?$/, "");
      suspects.push({
        id: `${mod}:${name}`,
        kind,
        path: file.path,
        line: init.loc?.start.line ?? 1,
        source: redactSource(file.text, init, ast.comments ?? []),
      });
    };
    for (const n of ast.program.body) {
      if (n.type === "ExportDefaultDeclaration") consider("default", n.declaration);
      if (n.type === "ExportNamedDeclaration" && n.declaration?.type === "VariableDeclaration") {
        for (const d of n.declaration.declarations) if (d.id.type === "Identifier") consider(d.id.name, d.init);
      }
    }
  }
  return { publicCount, suspects, unparsed };
}
