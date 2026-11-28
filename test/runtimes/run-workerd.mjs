// Runs worker.mjs in workerd, the Cloudflare Workers runtime, through miniflare.
import { readFileSync } from "node:fs";
import { Miniflare } from "miniflare";

const read = (p) => readFileSync(new URL(p, import.meta.url), "utf8");
const mf = new Miniflare({
  modules: [
    { type: "ESModule", path: "test/runtimes/worker.mjs", contents: read("./worker.mjs") },
    { type: "ESModule", path: "dist/index.js", contents: read("../../dist/index.js") },
  ],
  compatibilityDate: "2025-09-01",
  bindings: process.env.NODERINGS_TOKEN ? { NODERINGS_TOKEN: process.env.NODERINGS_TOKEN } : {},
});
const res = await mf.dispatchFetch("http://localhost/");
const body = await res.text();
await mf.dispose();
console.log(res.status, body);
if (body !== '{"org":true,"notFound":true}') process.exit(1);
