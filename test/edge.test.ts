// The SDK runs in Vercel's Edge runtime: the built bundle, evaluated in @edge-runtime/vm
// (the same VM Vercel uses for edge functions locally), with no Node.js APIs.
import { readFileSync } from "node:fs";
import { EdgeVM } from "@edge-runtime/vm";
import { build } from "tsup";
import { beforeAll, describe, expect, it } from "vitest";

let bundle = "";

beforeAll(async () => {
  await build({
    entry: { edge: "src/index.ts" },
    format: ["iife"],
    globalName: "NodeRingsSDK",
    outDir: "node_modules/.cache/edge-test",
    platform: "browser",
    target: "es2022",
    silent: true,
    dts: false,
    clean: true,
  });
  bundle = readFileSync("node_modules/.cache/edge-test/edge.global.js", "utf8");
}, 60_000);

describe("edge runtime", () => {
  it("uses no Node.js modules", () => {
    const esm = readFileSync("src/core.ts", "utf8") + readFileSync("src/client.ts", "utf8") + readFileSync("src/errors.ts", "utf8");
    expect(esm).not.toMatch(/from "node:|require\(|Buffer\./);
  });

  it("calls the API, retries and throws typed errors inside EdgeVM", async () => {
    const vm = new EdgeVM();
    const calls: string[] = [];
    vm.context.fakeFetch = async (url: string, init: RequestInit) => {
      calls.push(`${init.method} ${url}`);
      if (calls.length === 1) return new vm.context.Response("{}", { status: 503 });
      if (String(url).includes("missing")) return new vm.context.Response('{"code":5,"message":"not found"}', { status: 404 });
      return new vm.context.Response(JSON.stringify({ virtualMachines: [{ id: "a", hostname: "edge" }], totalCount: 1 }), { status: 200 });
    };
    vm.evaluate(bundle);
    const out = await vm.evaluate(`(async () => {
      const c = new NodeRingsSDK.NodeRings({ token: "t", fetch: fakeFetch, minBackoff: 0, maxBackoff: 0 });
      const names = [];
      for await (const v of c.virtualMachine.listVirtualMachinesAll()) names.push(v.hostname);
      let err = "";
      try { await c.virtualMachine.getVirtualMachine("missing"); } catch (e) { err = e.name + ":" + (e instanceof NodeRingsSDK.NotFoundError); }
      const created = await c.virtualMachine.createVirtualMachine({ hostname: "x" });
      return JSON.stringify({ names, err, uuid: typeof crypto.randomUUID() });
    })()`);
    expect(JSON.parse(out)).toEqual({ names: ["edge"], err: "NotFoundError:true", uuid: "string" });
    expect(calls[0]).toBe("GET https://api.noderings.com/v1/virtual-machines?page=0&pageSize=100");
    expect(calls).toHaveLength(4);
  });
});
