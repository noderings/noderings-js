// A Cloudflare Worker using the built SDK, run in workerd by run-workerd.mjs. With a token it
// calls the real API; without one it answers from a fake fetch.
import { NodeRings, NotFoundError } from "../../dist/index.js";

export default {
  async fetch(_req, env) {
    const fake = async (url) =>
      String(url).includes("/v1/virtual-machines/")
        ? new Response('{"code":5,"message":"not found"}', { status: 404 })
        : new Response(JSON.stringify({ organization: { id: "org" }, sshKeys: [] }));
    const c = new NodeRings(env.NODERINGS_TOKEN ? { token: env.NODERINGS_TOKEN } : { token: "t", fetch: fake });
    const org = await c.organization.getOrganization();
    const keys = [];
    for await (const k of c.sshKey.listSshKeysAll({ pageSize: 2 })) keys.push(k.id);
    let notFound = false;
    try {
      await c.virtualMachine.getVirtualMachine(crypto.randomUUID());
    } catch (e) {
      notFound = e instanceof NotFoundError;
    }
    return Response.json({ org: !!org.organization?.id, notFound });
  },
};
