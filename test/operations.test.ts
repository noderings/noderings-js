// Every generated method against the API description: HTTP method, path, query and body.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { client, recorder } from "./helpers.js";
import { OPERATIONS } from "./operations.js";

type Schema = { $ref?: string; type?: string; items?: Schema; properties?: Record<string, Schema>; readOnly?: boolean; enum?: string[] };
type Param = { name: string; in: string; schema?: Schema };
type Op = {
  operationId: string;
  tags?: string[];
  parameters?: Param[];
  requestBody?: { $ref?: string; content?: Record<string, { schema: Schema }> };
};

const spec = JSON.parse(readFileSync(new URL("../api/openapi.json", import.meta.url), "utf8"));
const schemas: Record<string, Schema> = spec.components.schemas;
const byId = new Map<string, { path: string; method: string; op: Op }>();
for (const [path, methods] of Object.entries<Record<string, Op>>(spec.paths)) {
  for (const [method, op] of Object.entries(methods)) byId.set(op.operationId, { path, method: method.toUpperCase(), op });
}
const ref = (r: string) => r.slice(r.lastIndexOf("/") + 1);

function sample(s: Schema | undefined): unknown {
  if (!s) return "v";
  if (s.$ref) {
    const t = schemas[ref(s.$ref)];
    if (t?.enum) return t.enum[t.enum.length - 1];
    if (t?.type && t.type !== "object") return sample(t);
    return {};
  }
  if (s.enum) return s.enum[s.enum.length - 1];
  switch (s.type) {
    case "integer":
    case "number":
      return 7;
    case "boolean":
      return true;
    case "array":
      return [sample(s.items)];
    case "object":
      return {};
    default:
      return "v";
  }
}

function bodySchema(op: Op): Schema | undefined {
  let rb = op.requestBody;
  if (!rb) return undefined;
  if (rb.$ref) rb = spec.components.requestBodies[ref(rb.$ref)];
  const s = rb!.content!["application/json"]!.schema;
  return s.$ref ? schemas[ref(s.$ref)] : s;
}

describe("generated operations", () => {
  it("cover every operation", () => {
    const excluded = new Set(["WebhookService", "EnforcementService"]);
    const want = [...byId.values()].filter((o) => !excluded.has(o.op.tags?.[0] ?? "")).map((o) => o.op.operationId);
    expect(OPERATIONS.map((o) => o[2]).sort()).toEqual(want.sort());
    expect(OPERATIONS).toHaveLength(545);
  });

  it.each(OPERATIONS)("%s.%s (%s)", async (service, method, operationId) => {
    const rec = recorder();
    const c = client(rec) as unknown as Record<string, Record<string, (...a: unknown[]) => Promise<unknown>>>;
    const { path, method: http, op } = byId.get(operationId)!;
    const pathNames = [...path.matchAll(/\{([^}]+)\}/g)].map((x) => x[1]!);
    const args: unknown[] = pathNames.map((n) => `a/${n} b`);
    const bs = bodySchema(op);
    const query = (op.parameters ?? []).filter((p) => p.in === "query");
    let wantBody: string[] | undefined;
    if (bs) {
      const props = Object.entries(bs.properties ?? {}).filter(([, v]) => !v.readOnly);
      args.push(Object.fromEntries(props.map(([k, v]) => [k, sample(v)])));
      wantBody = props.map(([k]) => k);
      if (bs.properties?.idempotencyKey) wantBody = [...new Set([...wantBody, "idempotencyKey"])];
    } else if (query.length) {
      args.push(Object.fromEntries(query.map((q) => [q.name, sample(q.schema)])));
    }
    const fn = c[service]![method]!;
    expect(fn.length, "declared parameters").toBeLessThanOrEqual(args.length + 1);
    await fn.apply(c[service], args);
    const r = rec.last;
    expect(r.method).toBe(http);
    let expected = path;
    for (const n of pathNames) expected = expected.replace(`{${n}}`, encodeURIComponent(`a/${n} b`));
    expect(r.url.pathname).toBe(expected);
    expect(new Set(r.url.searchParams.keys())).toEqual(new Set(bs ? [] : query.map((q) => q.name)));
    if (bs) {
      expect(Object.keys(r.body as object).sort()).toEqual(wantBody!.sort());
      expect(r.headers.get("content-type")).toBe("application/json");
    } else {
      expect(r.body).toBeUndefined();
    }
    expect(r.headers.get("authorization")).toBe("Bearer tok");
  });
});
