import { APIConnectionError, type APIError, APITimeoutError, errorFromResponse } from "./errors.js";

/** The SDK version, sent in the User-Agent header. */
export const VERSION = "0.1.1";

/** The public NodeRings API. */
export const DEFAULT_BASE_URL = "https://api.noderings.com";

/** Options for one call. Every generated method takes them as its last argument. */
export interface RequestOptions {
  /** Abort the call. */
  signal?: AbortSignal;
  /** Milliseconds for each attempt. Defaults to the client's `timeout`. */
  timeout?: number;
  /** Retries for this call. Defaults to the client's `maxRetries`. */
  maxRetries?: number;
  /** Extra request headers. */
  headers?: Record<string, string>;
}

/** Settings of a {@link NodeRings} client. */
export interface ClientOptions {
  /** A NodeRings service account token. Defaults to the `NODERINGS_TOKEN` environment variable. */
  token?: string;
  /**
   * Send every request in this organization (the `X-Organization-ID` header). Defaults to
   * `NODERINGS_ORGANIZATION_ID`, else the token's own organization.
   */
  organizationId?: string;
  /** Another API endpoint. Defaults to `NODERINGS_BASE_URL`, else `https://api.noderings.com`. */
  baseURL?: string;
  /** Milliseconds for each attempt of a request. Default 60 000. */
  timeout?: number;
  /**
   * How often a failed request is retried. Default 3; 0 turns retrying off. Retried: rate
   * limits (HTTP 429, unless a plan quota is used up), and connection errors and HTTP 502, 503
   * and 504 when the request is safe to repeat (reads, PUT, DELETE, and creates that carry an
   * idempotency key). `Retry-After` is honoured.
   */
  maxRetries?: number;
  /** The first and largest wait between attempts, in milliseconds. Default 500 and 10 000. */
  minBackoff?: number;
  maxBackoff?: number;
  /** A product token such as `"my-app/1.2"`, sent in front of the SDK's own User-Agent. */
  userAgent?: string;
  /** Your own `fetch`, for proxies or tests. Defaults to the global `fetch`. */
  fetch?: typeof fetch;
  /** Called once per HTTP attempt with the method, path, status (0 on a network error) and duration. Never sees tokens or bodies. */
  onRequest?: (info: { method: string; path: string; status: number; durationMs: number; attempt: number }) => void;
}

/** @internal How the generated services call the API. */
export interface Transport {
  call<T>(method: string, path: string, req: { query?: object; body?: object; idempotent?: boolean }, options?: RequestOptions): Promise<T>;
}

/** An environment variable, or undefined where there is none or reading it is not allowed (Deno without --allow-env). */
function envVar(name: string): string | undefined {
  try {
    return (globalThis as { process?: { env?: Record<string, string | undefined> } }).process?.env?.[name];
  } catch {
    return undefined;
  }
}

function scalar(v: unknown): string {
  if (typeof v === "boolean") return v ? "true" : "false";
  if (v instanceof Date) return v.toISOString();
  return String(v);
}

/** @internal Query parameters, leaving out undefined and null ones; arrays repeat the name. */
export function encodeQuery(query: object | undefined): string {
  if (!query) return "";
  const q = new URLSearchParams();
  for (const [k, v] of Object.entries(query)) {
    if (v === undefined || v === null) continue;
    if (Array.isArray(v)) for (const x of v) q.append(k, scalar(x));
    else q.append(k, scalar(v));
  }
  const s = q.toString();
  return s ? `?${s}` : "";
}

function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(signal.reason);
    const t = setTimeout(() => {
      signal?.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(t);
      reject(signal?.reason);
    };
    signal?.addEventListener("abort", onAbort, { once: true });
  });
}

/** @internal */
export { sleep };

function retryAfterMs(h: Headers): number {
  const v = (h.get("retry-after") ?? "").trim();
  if (!v) return 0;
  if (/^\d+$/.test(v)) return Number(v) * 1000;
  const t = Date.parse(v);
  return Number.isNaN(t) ? 0 : Math.max(0, t - Date.now());
}

/** @internal The HTTP core of a client. */
export class Core implements Transport {
  readonly baseURL: string;
  readonly organizationId: string | undefined;
  readonly timeout: number;
  readonly maxRetries: number;
  readonly minBackoff: number;
  readonly maxBackoff: number;
  readonly userAgent: string;
  readonly #token: string;
  readonly #fetch: typeof fetch;
  readonly #onRequest: ClientOptions["onRequest"];

  constructor(opts: ClientOptions = {}) {
    const token = (opts.token ?? envVar("NODERINGS_TOKEN") ?? "").trim();
    if (!token) throw new Error("noderings: a token is required: pass { token } or set NODERINGS_TOKEN");
    let base = (opts.baseURL ?? envVar("NODERINGS_BASE_URL") ?? DEFAULT_BASE_URL).trim();
    let end = base.length;
    while (end > 0 && base[end - 1] === "/") end--; // drop trailing slashes without a regex (no ReDoS)
    base = base.slice(0, end);
    let url: URL;
    try {
      url = new URL(base);
    } catch {
      throw new Error(`noderings: invalid base URL ${JSON.stringify(base)}`);
    }
    if (url.protocol !== "https:" && url.protocol !== "http:") throw new Error(`noderings: invalid base URL ${JSON.stringify(base)}`);
    this.maxRetries = opts.maxRetries ?? 3;
    this.minBackoff = opts.minBackoff ?? 500;
    this.maxBackoff = opts.maxBackoff ?? 10_000;
    if (this.maxRetries < 0 || this.minBackoff < 0 || this.maxBackoff < this.minBackoff)
      throw new Error("noderings: invalid retry settings");
    this.#token = token;
    this.baseURL = base;
    this.organizationId = (opts.organizationId ?? envVar("NODERINGS_ORGANIZATION_ID") ?? "").trim() || undefined;
    this.timeout = opts.timeout ?? 60_000;
    this.userAgent = `${opts.userAgent?.trim() ? `${opts.userAgent.trim()} ` : ""}noderings-js/${VERSION}`;
    if (!opts.fetch && typeof globalThis.fetch !== "function") throw new Error("noderings: no fetch available; pass { fetch }");
    // Call the global fetch through globalThis: Cloudflare Workers reject it with another `this`.
    this.#fetch = opts.fetch ?? ((input, init) => globalThis.fetch(input, init));
    this.#onRequest = opts.onRequest;
  }

  /**
   * Call any API path, for operations the SDK does not cover yet. `body` is sent as JSON. Returns
   * the decoded JSON (or `undefined` for an empty response).
   */
  async request<T = unknown>(
    method: string,
    path: string,
    req: { query?: object; body?: unknown } = {},
    options?: RequestOptions,
  ): Promise<T> {
    const text = await this.#send(method.toUpperCase(), path, req.query, req.body, false, options);
    return (text.trim() ? JSON.parse(text) : undefined) as T;
  }

  /** @internal */
  async call<T>(
    method: string,
    path: string,
    req: { query?: object; body?: object; idempotent?: boolean },
    options?: RequestOptions,
  ): Promise<T> {
    let body: object | undefined = req.body;
    if (req.idempotent && body && !(body as { idempotencyKey?: string }).idempotencyKey) {
      body = { ...body, idempotencyKey: crypto.randomUUID() };
    }
    const text = await this.#send(method, path, req.query, body, !!req.idempotent, options);
    return (text.trim() ? JSON.parse(text) : {}) as T;
  }

  #backoff(attempt: number, hint: number): number {
    let d = Math.min(this.minBackoff * 2 ** Math.min(attempt, 16), this.maxBackoff);
    d = d / 2 + Math.random() * (d / 2);
    if (hint > d) d = Math.min(hint, this.maxBackoff);
    return d;
  }

  async #send(
    method: string,
    path: string,
    query: object | undefined,
    body: unknown,
    idempotent: boolean,
    options: RequestOptions = {},
  ): Promise<string> {
    const url = this.baseURL + path + encodeQuery(query);
    const safe = ["GET", "HEAD", "PUT", "DELETE"].includes(method) || idempotent;
    const maxRetries = options.maxRetries ?? this.maxRetries;
    const timeout = options.timeout ?? this.timeout;
    const payload = body === undefined ? undefined : JSON.stringify(body);
    const headers: Record<string, string> = {
      ...options.headers,
      Authorization: `Bearer ${this.#token}`,
      Accept: "application/json",
      "User-Agent": this.userAgent,
    };
    if (payload !== undefined) headers["Content-Type"] = "application/json";
    if (this.organizationId) headers["X-Organization-ID"] = this.organizationId;

    for (let attempt = 0; ; attempt++) {
      const ctrl = new AbortController();
      let timedOut = false;
      const timer = setTimeout(() => {
        timedOut = true;
        ctrl.abort();
      }, timeout);
      const onAbort = () => ctrl.abort(options.signal?.reason);
      if (options.signal?.aborted) throw options.signal.reason;
      options.signal?.addEventListener("abort", onAbort, { once: true });
      const start = Date.now();
      let resp: Response;
      let text: string;
      try {
        resp = await this.#fetch(url, { method, headers, body: payload, signal: ctrl.signal });
        text = await resp.text();
      } catch (e) {
        this.#onRequest?.({ method, path, status: 0, durationMs: Date.now() - start, attempt });
        if (options.signal?.aborted) throw options.signal.reason;
        const err = timedOut
          ? new APITimeoutError(`${method} ${path}: timed out after ${timeout} ms`)
          : new APIConnectionError(`${method} ${path}: ${(e as Error)?.message ?? e}`);
        (err as { cause?: unknown }).cause = e;
        if (!safe || attempt >= maxRetries) throw err;
        await sleep(this.#backoff(attempt, 0), options.signal);
        continue;
      } finally {
        clearTimeout(timer);
        options.signal?.removeEventListener("abort", onAbort);
      }
      this.#onRequest?.({ method, path, status: resp.status, durationMs: Date.now() - start, attempt });
      if (resp.ok) return text;
      const err: APIError = errorFromResponse(resp.status, text, resp.headers, method, path);
      const retryable = err.status === 429 ? !err.isQuotaExceeded : [502, 503, 504].includes(err.status) && safe;
      if (attempt >= maxRetries || !retryable) throw err;
      await sleep(this.#backoff(attempt, retryAfterMs(resp.headers)), options.signal);
    }
  }
}
