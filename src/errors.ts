/** A gRPC status code, as the API puts it in error bodies. */
export const Code = {
  OK: 0,
  CANCELED: 1,
  UNKNOWN: 2,
  INVALID_ARGUMENT: 3,
  DEADLINE_EXCEEDED: 4,
  NOT_FOUND: 5,
  ALREADY_EXISTS: 6,
  PERMISSION_DENIED: 7,
  RESOURCE_EXHAUSTED: 8,
  FAILED_PRECONDITION: 9,
  ABORTED: 10,
  OUT_OF_RANGE: 11,
  UNIMPLEMENTED: 12,
  INTERNAL: 13,
  UNAVAILABLE: 14,
  DATA_LOSS: 15,
  UNAUTHENTICATED: 16,
} as const;
export type Code = (typeof Code)[keyof typeof Code];

const CODE_FROM_HTTP: Record<number, Code> = {
  400: Code.INVALID_ARGUMENT,
  401: Code.UNAUTHENTICATED,
  403: Code.PERMISSION_DENIED,
  404: Code.NOT_FOUND,
  409: Code.ALREADY_EXISTS,
  429: Code.RESOURCE_EXHAUSTED,
  501: Code.UNIMPLEMENTED,
  503: Code.UNAVAILABLE,
  504: Code.DEADLINE_EXCEEDED,
};

/** One entry of an error's details, for example a `google.rpc.ErrorInfo`. */
export interface ErrorDetail {
  "@type"?: string;
  reason?: string;
  domain?: string;
  metadata?: Record<string, string>;
  [key: string]: unknown;
}

/** Base class of every error the SDK throws. */
export class NodeRingsError extends Error {
  override name = "NodeRingsError";
}

/** The API could not be reached: DNS, connection or TLS failure. */
export class APIConnectionError extends NodeRingsError {
  override name = "APIConnectionError";
}

/** The request timed out (the client's or the call's `timeout`). */
export class APITimeoutError extends APIConnectionError {
  override name = "APITimeoutError";
}

/** The API answered with an error. */
export class APIError extends NodeRingsError {
  override name = "APIError";
  /** The HTTP status code. */
  readonly status: number;
  /** The API's gRPC status code. */
  readonly code: Code;
  /** The structured details, for example a `google.rpc.ErrorInfo` with a reason such as `VM_LIMIT_REACHED`. */
  readonly details: ErrorDetail[];
  /** The request. */
  readonly method: string;
  readonly path: string;
  /** The response headers. */
  readonly headers: Headers;
  /** The API's message, meant for people. */
  readonly apiMessage: string;

  constructor(status: number, code: Code, message: string, details: ErrorDetail[], method: string, path: string, headers: Headers) {
    const msg = message.trim() || `HTTP ${status}`;
    super(`${method} ${path}: ${msg} (HTTP ${status})`);
    this.status = status;
    this.code = code;
    this.apiMessage = message;
    this.details = details;
    this.method = method;
    this.path = path;
    this.headers = headers;
  }

  /** The reason of the first `google.rpc.ErrorInfo` detail, or `""`. */
  get reason(): string {
    for (const d of this.details) {
      if (String(d["@type"] ?? "").endsWith("google.rpc.ErrorInfo") && d.reason) return String(d.reason);
    }
    return "";
  }

  /** A plan quota, such as the number of virtual machines, is used up. */
  get isQuotaExceeded(): boolean {
    return this.reason.endsWith("LIMIT_REACHED");
  }

  /** Another operation on the resource is still running. The call succeeds when retried later. */
  get isBusy(): boolean {
    return this.code === Code.FAILED_PRECONDITION && this.apiMessage.toLowerCase().includes("in progress");
  }
}

/** HTTP 400: the request was rejected as invalid. */
export class BadRequestError extends APIError {
  override name = "BadRequestError";
}
/** HTTP 401: the token is missing or was rejected. */
export class AuthenticationError extends APIError {
  override name = "AuthenticationError";
}
/** HTTP 403: the token lacks a permission. */
export class PermissionDeniedError extends APIError {
  override name = "PermissionDeniedError";
}
/** HTTP 404: the resource does not exist. */
export class NotFoundError extends APIError {
  override name = "NotFoundError";
}
/** HTTP 409: the resource already exists, or the change conflicts with its state. */
export class ConflictError extends APIError {
  override name = "ConflictError";
}
/** HTTP 429: the API asked to slow down. The SDK has already retried. */
export class RateLimitError extends APIError {
  override name = "RateLimitError";
}
/** HTTP 429 with a reason ending in `LIMIT_REACHED`: a plan quota is used up. Not retried. */
export class QuotaExceededError extends APIError {
  override name = "QuotaExceededError";
}
/** HTTP 500 or above. */
export class InternalServerError extends APIError {
  override name = "InternalServerError";
}

/** @internal */
export function errorFromResponse(status: number, text: string, headers: Headers, method: string, path: string): APIError {
  let code: Code | undefined;
  let message = "";
  let details: ErrorDetail[] = [];
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    raw = undefined;
  }
  if (raw && typeof raw === "object" && !Array.isArray(raw)) {
    const r = raw as { code?: unknown; message?: unknown; details?: unknown };
    const c = Number(r.code ?? 0);
    code = c > 0 && c <= 16 ? (c as Code) : undefined;
    message = typeof r.message === "string" ? r.message : "";
    details = Array.isArray(r.details) ? r.details.filter((d): d is ErrorDetail => !!d && typeof d === "object") : [];
  } else {
    message = text.trim();
    if (message.length > 300) message = `${message.slice(0, 300)}...`;
  }
  code ??= CODE_FROM_HTTP[status] ?? Code.UNKNOWN;
  const args = [status, code, message, details, method, path, headers] as const;
  let cls: typeof APIError = APIError;
  if (status === 400) cls = BadRequestError;
  else if (status === 401) cls = AuthenticationError;
  else if (status === 403) cls = PermissionDeniedError;
  else if (status === 404) cls = NotFoundError;
  else if (status === 409) cls = ConflictError;
  else if (status === 429) cls = RateLimitError;
  else if (status >= 500) cls = InternalServerError;
  const err = new cls(...args);
  if (status === 429 && err.isQuotaExceeded) return new QuotaExceededError(...args);
  return err;
}
