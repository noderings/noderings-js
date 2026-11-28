import { NodeRings, NotFoundError } from "../../dist/index.js";

let n = 0;
const fetch = async (url) => {
  n++;
  if (n === 1) return new Response("{}", { status: 503 });
  if (String(url).includes("missing")) return new Response('{"code":5}', { status: 404 });
  return new Response(JSON.stringify({ virtualMachines: [{ id: "a" }], totalCount: 1 }));
};
const c = new NodeRings({ token: "t", fetch, minBackoff: 0, maxBackoff: 0 });
const ids = [];
for await (const v of c.virtualMachine.listVirtualMachinesAll()) ids.push(v.id);
let nf = false;
try {
  await c.virtualMachine.getVirtualMachine("missing");
} catch (e) {
  nf = e instanceof NotFoundError;
}
await c.virtualMachine.createVirtualMachine({ hostname: "x" });
console.log(JSON.stringify({ ids, nf, calls: n }));
