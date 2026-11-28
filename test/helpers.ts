import { NodeRings } from "../src/index.js";

export interface Recorded {
  method: string;
  url: URL;
  headers: Headers;
  body: unknown;
}

type Reply = Response | Error | ((r: Recorded) => Response);

/** A fake fetch that records requests and answers from a queue, then from `fallback`. */
export function recorder() {
  const requests: Recorded[] = [];
  const queue: Reply[] = [];
  let fallback: (r: Recorded) => Response = () => json({});
  const fetch = async (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
    const r: Recorded = {
      method: init?.method ?? "GET",
      url: new URL(String(input)),
      headers: new Headers(init?.headers),
      body: init?.body ? JSON.parse(String(init.body)) : undefined,
    };
    requests.push(r);
    if (init?.signal?.aborted) throw init.signal.reason ?? new Error("aborted");
    const next = queue.shift();
    if (next instanceof Error) throw next;
    if (typeof next === "function") return next(r);
    return next ?? fallback(r);
  };
  return {
    requests,
    queue,
    fetch: fetch as typeof globalThis.fetch,
    get last(): Recorded {
      return requests[requests.length - 1]!;
    },
    set fallback(f: (r: Recorded) => Response) {
      fallback = f;
    },
  };
}

export function json(body: unknown, status = 200, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", ...headers } });
}

export function apiError(status: number, code = 0, message = "boom", reason = "", headers: Record<string, string> = {}): Response {
  const details = reason ? [{ "@type": "type.googleapis.com/google.rpc.ErrorInfo", reason }] : [];
  return json({ code, message, details }, status, headers);
}

export function client(rec: ReturnType<typeof recorder>, extra: Record<string, unknown> = {}) {
  return new NodeRings({ token: "tok", baseURL: "https://api.test", fetch: rec.fetch, minBackoff: 0, maxBackoff: 0, ...extra });
}
