import { afterEach, describe, expect, it, vi } from "vitest";
import { encodeQuery } from "../src/core.js";
import {
  APIConnectionError,
  APITimeoutError,
  AuthenticationError,
  BadRequestError,
  Code,
  ConflictError,
  Distro,
  InternalServerError,
  isFinalDomainOrder,
  NodeRings,
  NotFoundError,
  OperationStatus,
  PermissionDeniedError,
  QuotaExceededError,
  RateLimitError,
  VERSION,
  WaitTimeoutError,
} from "../src/index.js";
import { apiError, client, json, recorder } from "./helpers.js";

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("client", () => {
  it("VERSION matches package.json", async () => {
    const { readFileSync } = await import("node:fs");
    expect(VERSION).toBe(JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8")).version);
  });

  it("needs a token and reads NODERINGS_TOKEN", () => {
    vi.stubEnv("NODERINGS_TOKEN", "");
    expect(() => new NodeRings({ fetch: recorder().fetch })).toThrow(/token/);
    vi.stubEnv("NODERINGS_TOKEN", " env-token ");
    const rec = recorder();
    const c = new NodeRings({ fetch: rec.fetch });
    return c.virtualMachine.listVirtualMachines().then(() => expect(rec.last.headers.get("authorization")).toBe("Bearer env-token"));
  });

  it("calls the global fetch with globalThis as this (Cloudflare Workers require it)", async () => {
    const strictFetch = vi.fn(function (this: unknown) {
      if (this !== globalThis && this !== undefined) throw new TypeError("Illegal invocation");
      return Promise.resolve(json({}));
    });
    vi.stubGlobal("fetch", strictFetch);
    try {
      await new NodeRings({ token: "t" }).virtualMachine.listVirtualMachines();
      expect(strictFetch).toHaveBeenCalledOnce();
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("rejects bad settings", () => {
    expect(() => new NodeRings({ token: "t", baseURL: "not a url" })).toThrow(/base URL/);
    expect(() => new NodeRings({ token: "t", baseURL: "ftp://x" })).toThrow(/base URL/);
    expect(() => new NodeRings({ token: "t", maxRetries: -1 })).toThrow(/retry/);
  });

  it("sends the headers", async () => {
    const rec = recorder();
    const c = client(rec, { organizationId: "org-1", userAgent: "my-app/1.2", baseURL: "https://api.test/" });
    await c.virtualMachine.listVirtualMachines();
    const h = rec.last.headers;
    expect(h.get("x-organization-id")).toBe("org-1");
    expect(h.get("user-agent")).toBe(`my-app/1.2 noderings-js/${VERSION}`);
    expect(h.get("accept")).toBe("application/json");
    expect(rec.last.url.toString()).toBe("https://api.test/v1/virtual-machines");
    expect(c.baseURL).toBe("https://api.test");
    expect(c.organizationId).toBe("org-1");
    expect(JSON.stringify(c)).not.toContain("tok");
  });

  it("decodes responses as plain objects", async () => {
    const rec = recorder();
    rec.fallback = () => json({ id: "vm-1", hostname: "web", operationStatus: "OPERATION_STATUS_STARTED", newField: 1 });
    const vm = await client(rec).virtualMachine.getVirtualMachine("vm-1");
    expect(vm.hostname).toBe("web");
    expect(vm.operationStatus).toBe(OperationStatus.STARTED);
    expect((vm as Record<string, unknown>).newField).toBe(1);
  });

  it("sets an idempotency key on creates without changing your object", async () => {
    const rec = recorder();
    const c = client(rec);
    const body = { hostname: "web-1", planId: "p", regionId: "r", distro: Distro.UBUNTU_26_04, sshKeyIds: ["k"] };
    await c.virtualMachine.createVirtualMachine(body);
    const sent = rec.last.body as Record<string, string>;
    expect(sent.idempotencyKey).toMatch(/^[0-9a-f-]{36}$/);
    expect(body).not.toHaveProperty("idempotencyKey");
    await c.virtualMachine.createVirtualMachine({ hostname: "x", idempotencyKey: "mine" });
    expect((rec.last.body as Record<string, string>).idempotencyKey).toBe("mine");
  });

  it("encodes query parameters", async () => {
    const rec = recorder();
    await client(rec).virtualMachine.listVirtualMachines({ page: 0, pageSize: 5, filterOperationStatus: OperationStatus.STARTED });
    expect(Object.fromEntries(rec.last.url.searchParams)).toEqual({
      page: "0",
      pageSize: "5",
      filterOperationStatus: "OPERATION_STATUS_STARTED",
    });
    expect(encodeQuery({ a: [1, 2], b: false, c: undefined, d: null, t: new Date("2026-01-02T00:00:00Z") })).toBe(
      "?a=1&a=2&b=false&t=2026-01-02T00%3A00%3A00.000Z",
    );
    expect(encodeQuery({})).toBe("");
  });

  it("escapes path parameters", async () => {
    const rec = recorder();
    await client(rec).virtualMachine.getVirtualMachine("a/b c?");
    expect(rec.last.url.pathname).toBe("/v1/virtual-machines/a%2Fb%20c%3F");
  });

  it("sends {} for operations with an empty body", async () => {
    const rec = recorder();
    await client(rec).virtualMachine.stopVirtualMachine("x");
    expect(rec.last.body).toEqual({});
  });
});

describe("retries", () => {
  it("retries rate limits and 503 on reads", async () => {
    const rec = recorder();
    rec.queue.push(apiError(429, 8, "slow", "", { "retry-after": "0" }), apiError(503, 14), json({ hostname: "ok" }));
    expect((await client(rec).virtualMachine.getVirtualMachine("x")).hostname).toBe("ok");
    expect(rec.requests).toHaveLength(3);
  });

  it("does not retry a used-up quota", async () => {
    const rec = recorder();
    rec.queue.push(apiError(429, 8, "VM limit reached", "VM_LIMIT_REACHED"));
    const e = await client(rec)
      .virtualMachine.createVirtualMachine({ hostname: "x" })
      .catch((e) => e);
    expect(e).toBeInstanceOf(QuotaExceededError);
    expect(e.reason).toBe("VM_LIMIT_REACHED");
    expect(e.isQuotaExceeded).toBe(true);
    expect(rec.requests).toHaveLength(1);
  });

  it("does not retry a POST without an idempotency key on 503", async () => {
    const rec = recorder();
    rec.queue.push(apiError(503, 14));
    await expect(client(rec).dnsZone.createDnsZone({ name: "example.com" })).rejects.toBeInstanceOf(InternalServerError);
    expect(rec.requests).toHaveLength(1);
  });

  it("retries a create with the same idempotency key", async () => {
    const rec = recorder();
    rec.queue.push(apiError(503, 14), json({}));
    await client(rec).virtualMachine.createVirtualMachine({ hostname: "x" });
    expect(rec.requests).toHaveLength(2);
    expect((rec.requests[0]!.body as { idempotencyKey: string }).idempotencyKey).toBe(
      (rec.requests[1]!.body as { idempotencyKey: string }).idempotencyKey,
    );
  });

  it("gives up after maxRetries", async () => {
    const rec = recorder();
    rec.fallback = () => apiError(502);
    await expect(client(rec, { maxRetries: 2 }).virtualMachine.listVirtualMachines()).rejects.toBeInstanceOf(InternalServerError);
    expect(rec.requests).toHaveLength(3);
    rec.requests.length = 0;
    await expect(client(rec).virtualMachine.listVirtualMachines({}, { maxRetries: 0 })).rejects.toBeInstanceOf(InternalServerError);
    expect(rec.requests).toHaveLength(1);
  });

  it("honours Retry-After", async () => {
    const rec = recorder();
    rec.queue.push(apiError(429, 8, "slow", "", { "retry-after": "1" }), json({}));
    const start = Date.now();
    await client(rec, { maxBackoff: 2000 }).virtualMachine.listVirtualMachines();
    expect(Date.now() - start).toBeGreaterThanOrEqual(900);
  });

  it("retries network errors only when safe", async () => {
    const rec = recorder();
    rec.queue.push(new TypeError("fetch failed"), json({}));
    await client(rec).virtualMachine.listVirtualMachines();
    expect(rec.requests).toHaveLength(2);
    rec.queue.push(new TypeError("fetch failed"));
    await expect(client(rec).dnsZone.createDnsZone({ name: "x" })).rejects.toBeInstanceOf(APIConnectionError);
  });

  it("times out", async () => {
    const slow = (async (_u: unknown, init?: RequestInit) =>
      new Promise((_, reject) => init?.signal?.addEventListener("abort", () => reject(new Error("aborted"))))) as typeof fetch;
    const c = new NodeRings({ token: "t", fetch: slow, timeout: 20, maxRetries: 1, minBackoff: 0, maxBackoff: 0 });
    await expect(c.virtualMachine.listVirtualMachines()).rejects.toBeInstanceOf(APITimeoutError);
  });

  it("stops when the caller aborts", async () => {
    const rec = recorder();
    rec.fallback = () => apiError(503);
    const ctrl = new AbortController();
    const p = client(rec, { minBackoff: 5000, maxBackoff: 5000 }).virtualMachine.listVirtualMachines({}, { signal: ctrl.signal });
    setTimeout(() => ctrl.abort(new Error("stop")), 20);
    await expect(p).rejects.toThrow("stop");
  });
});

describe("errors", () => {
  it.each([
    [400, BadRequestError, Code.INVALID_ARGUMENT],
    [401, AuthenticationError, Code.UNAUTHENTICATED],
    [403, PermissionDeniedError, Code.PERMISSION_DENIED],
    [404, NotFoundError, Code.NOT_FOUND],
    [409, ConflictError, Code.ALREADY_EXISTS],
    [500, InternalServerError, Code.UNKNOWN],
  ] as const)("HTTP %i", async (status, cls, code) => {
    const rec = recorder();
    rec.queue.push(new Response("plain text", { status }));
    const e = await client(rec)
      .dnsZone.createDnsZone({ name: "x" })
      .catch((e) => e);
    expect(e).toBeInstanceOf(cls);
    expect(e.code).toBe(code);
    expect(e.status).toBe(status);
    expect(e.message).toContain("POST /v1/dns/zones: plain text");
  });

  it("reads the error body", async () => {
    const rec = recorder();
    rec.queue.push(apiError(400, 9, "operation in progress"));
    const e = await client(rec)
      .virtualMachine.deleteVirtualMachine("x")
      .catch((e) => e);
    expect(e.code).toBe(Code.FAILED_PRECONDITION);
    expect(e.isBusy).toBe(true);
    rec.queue.push(apiError(429, 8));
    await expect(client(rec, { maxRetries: 0 }).virtualMachine.listVirtualMachines()).rejects.toBeInstanceOf(RateLimitError);
  });
});

describe("helpers", () => {
  function paged(total: number, field = "virtualMachines") {
    return (r: { url: URL }) => {
      const page = Number(r.url.searchParams.get("page"));
      const size = Number(r.url.searchParams.get("pageSize"));
      const items = Array.from({ length: Math.max(0, Math.min(total, (page + 1) * size) - page * size) }, (_, i) => ({
        id: String(page * size + i),
      }));
      return json({ [field]: items, totalCount: total });
    };
  }

  it("iterates every page", async () => {
    const rec = recorder();
    rec.fallback = paged(250);
    const ids: string[] = [];
    for await (const vm of client(rec).virtualMachine.listVirtualMachinesAll()) ids.push(vm.id!);
    expect(ids).toEqual(Array.from({ length: 250 }, (_, i) => String(i)));
    expect(rec.requests.map((r) => r.url.searchParams.get("page"))).toEqual(["0", "1", "2"]);
    rec.requests.length = 0;
    rec.fallback = paged(10);
    let n = 0;
    for await (const _ of client(rec).virtualMachine.listVirtualMachinesAll({ pageSize: 5 })) n++;
    expect(n).toBe(10);
    expect(rec.requests).toHaveLength(2);
  });

  it("waits for a status", async () => {
    const rec = recorder();
    const statuses = ["OPERATION_STATUS_CREATED", "OPERATION_STATUS_CREATED", "OPERATION_STATUS_STARTED"];
    rec.fallback = () => json({ id: "x", operationStatus: statuses.shift() });
    const vm = await client(rec).waitForVirtualMachineStatus("x", OperationStatus.STARTED, { interval: 1 });
    expect(vm.operationStatus).toBe(OperationStatus.STARTED);
    expect(rec.requests).toHaveLength(3);

    rec.fallback = () => json({ id: "x", operationStatus: "OPERATION_STATUS_CREATED" });
    const e = await client(rec)
      .waitForVirtualMachineStatus("x", [OperationStatus.STARTED], { interval: 5, timeout: 30 })
      .catch((e) => e);
    expect(e).toBeInstanceOf(WaitTimeoutError);
    expect(e.last.operationStatus).toBe(OperationStatus.CREATED);

    rec.fallback = () => apiError(404, 5);
    await client(rec).waitForVirtualMachineDeleted("x", { interval: 1 });
  });

  it("waits for a domain order", async () => {
    const rec = recorder();
    const states = ["DOMAIN_ORDER_STATE_PROCESSING", "DOMAIN_ORDER_STATE_IN_REVIEW", "DOMAIN_ORDER_STATE_COMPLETED"];
    rec.fallback = () => json({ id: "o", state: states.shift() });
    const order = await client(rec).waitForDomainOrder("o", undefined, { interval: 1 });
    expect(order.state).toBe("DOMAIN_ORDER_STATE_COMPLETED");
    expect(rec.requests).toHaveLength(3);
    expect(rec.last.url.pathname).toBe("/v1/registrar/orders/o");

    rec.fallback = () => json({ id: "o", state: "DOMAIN_ORDER_STATE_IN_REVIEW" });
    const review = await client(rec).waitForDomainOrder("o", (o) => o.state === "DOMAIN_ORDER_STATE_IN_REVIEW", { interval: 1 });
    expect(review.state).toBe("DOMAIN_ORDER_STATE_IN_REVIEW");

    rec.fallback = () => json({ id: "o", state: "DOMAIN_ORDER_STATE_PROCESSING" });
    const e = await client(rec)
      .waitForDomainOrder("o", undefined, { interval: 5, timeout: 30 })
      .catch((e) => e);
    expect(e).toBeInstanceOf(WaitTimeoutError);
    expect(e.last.state).toBe("DOMAIN_ORDER_STATE_PROCESSING");
    expect(isFinalDomainOrder({ state: "DOMAIN_ORDER_STATE_FAILED" })).toBe(true);
    expect(isFinalDomainOrder({})).toBe(false);
  });

  it("raw requests", async () => {
    const rec = recorder();
    rec.fallback = () => json({ ok: 1 });
    const c = client(rec);
    expect(await c.request("get", "/v1/anything", { query: { a: 1 } })).toEqual({ ok: 1 });
    expect(rec.last.url.toString()).toBe("https://api.test/v1/anything?a=1");
    rec.fallback = () => new Response(null, { status: 204 });
    expect(await c.request("DELETE", "/v1/x", { body: { a: 1 } })).toBeUndefined();
    expect(rec.last.body).toEqual({ a: 1 });
  });
});
