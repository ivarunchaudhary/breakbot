/* eslint-disable */
/**
 * Generated `api` utility.
 *
 * THIS CODE IS AUTOMATICALLY GENERATED.
 *
 * To regenerate, run `npx convex dev`.
 * @module
 */

import type * as findings from "../findings.js";
import type * as lib_access from "../lib/access.js";
import type * as lib_checks_convexAuth from "../lib/checks/convexAuth.js";
import type * as lib_checks_dependencies from "../lib/checks/dependencies.js";
import type * as lib_checks_exposedFiles from "../lib/checks/exposedFiles.js";
import type * as lib_checks_headers from "../lib/checks/headers.js";
import type * as lib_checks_html from "../lib/checks/html.js";
import type * as lib_checks_repoFiles from "../lib/checks/repoFiles.js";
import type * as lib_checks_secrets from "../lib/checks/secrets.js";
import type * as lib_checks_types from "../lib/checks/types.js";
import type * as lib_score from "../lib/score.js";
import type * as lib_url from "../lib/url.js";
import type * as pipeline_agents from "../pipeline/agents.js";
import type * as pipeline_crawl from "../pipeline/crawl.js";
import type * as pipeline_liveChecks from "../pipeline/liveChecks.js";
import type * as pipeline_run from "../pipeline/run.js";
import type * as pipeline_safeFetch from "../pipeline/safeFetch.js";
import type * as pipeline_sandbox from "../pipeline/sandbox.js";
import type * as pipeline_verify from "../pipeline/verify.js";
import type * as scans from "../scans.js";
import type * as sites from "../sites.js";
import type * as users from "../users.js";

import type {
  ApiFromModules,
  FilterApi,
  FunctionReference,
} from "convex/server";

declare const fullApi: ApiFromModules<{
  findings: typeof findings;
  "lib/access": typeof lib_access;
  "lib/checks/convexAuth": typeof lib_checks_convexAuth;
  "lib/checks/dependencies": typeof lib_checks_dependencies;
  "lib/checks/exposedFiles": typeof lib_checks_exposedFiles;
  "lib/checks/headers": typeof lib_checks_headers;
  "lib/checks/html": typeof lib_checks_html;
  "lib/checks/repoFiles": typeof lib_checks_repoFiles;
  "lib/checks/secrets": typeof lib_checks_secrets;
  "lib/checks/types": typeof lib_checks_types;
  "lib/score": typeof lib_score;
  "lib/url": typeof lib_url;
  "pipeline/agents": typeof pipeline_agents;
  "pipeline/crawl": typeof pipeline_crawl;
  "pipeline/liveChecks": typeof pipeline_liveChecks;
  "pipeline/run": typeof pipeline_run;
  "pipeline/safeFetch": typeof pipeline_safeFetch;
  "pipeline/sandbox": typeof pipeline_sandbox;
  "pipeline/verify": typeof pipeline_verify;
  scans: typeof scans;
  sites: typeof sites;
  users: typeof users;
}>;

/**
 * A utility for referencing Convex functions in your app's public API.
 *
 * Usage:
 * ```js
 * const myFunctionReference = api.myModule.myFunction;
 * ```
 */
export declare const api: FilterApi<
  typeof fullApi,
  FunctionReference<any, "public">
>;

/**
 * A utility for referencing Convex functions in your app's internal API.
 *
 * Usage:
 * ```js
 * const myFunctionReference = internal.myModule.myFunction;
 * ```
 */
export declare const internal: FilterApi<
  typeof fullApi,
  FunctionReference<any, "internal">
>;

export declare const components: {};
