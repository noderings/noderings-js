/**
 * The JavaScript and TypeScript SDK for the NodeRings API. It runs anywhere with `fetch`:
 * Node.js 20+, Vercel (serverless and edge), Cloudflare Workers, Deno and Bun.
 *
 * ```ts
 * import { NodeRings } from "noderings";
 *
 * const client = new NodeRings(); // reads NODERINGS_TOKEN
 * const { virtualMachines } = await client.virtualMachine.listVirtualMachines();
 * ```
 *
 * @module
 */

export { isFinalDomainOrder, NodeRings, type WaitOptions, WaitTimeoutError } from "./client.js";
export { type ClientOptions, DEFAULT_BASE_URL, type RequestOptions, VERSION } from "./core.js";
export {
  APIConnectionError,
  APIError,
  APITimeoutError,
  AuthenticationError,
  BadRequestError,
  Code,
  ConflictError,
  type ErrorDetail,
  InternalServerError,
  NodeRingsError,
  NotFoundError,
  PermissionDeniedError,
  QuotaExceededError,
  RateLimitError,
} from "./errors.js";
export * from "./models.js";
export * from "./services.js";
