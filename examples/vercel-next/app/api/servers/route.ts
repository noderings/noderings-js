// A Next.js route handler on Vercel that lists your NodeRings servers.
// Set NODERINGS_TOKEN in the project's environment variables (Settings → Environment Variables).
// It runs on the Edge runtime; remove the next line to run it as a Node.js serverless function.
import { APIError, NodeRings } from "noderings";

export const runtime = "edge";
export const dynamic = "force-dynamic"; // read live data on every request, not at build time

export async function GET() {
  const client = new NodeRings(); // reads NODERINGS_TOKEN
  try {
    const servers = [];
    for await (const vm of client.virtualMachine.listVirtualMachinesAll()) {
      servers.push({ id: vm.id, hostname: vm.hostname, status: vm.operationStatus, ipv4: vm.ipv4 });
    }
    return Response.json({ servers });
  } catch (e) {
    if (e instanceof APIError) return Response.json({ error: e.apiMessage }, { status: e.status });
    throw e;
  }
}

// POST { "hostname": "...", "planId": "...", "regionId": "...", "sshKeyId": "..." } orders a server.
export async function POST(req: Request) {
  const client = new NodeRings();
  const { hostname, planId, regionId, sshKeyId } = await req.json();
  const created = await client.virtualMachine.createVirtualMachine({
    hostname,
    planId,
    regionId,
    distro: "DISTRO_UBUNTU_26_04",
    sshKeyIds: [sshKeyId],
  });
  return Response.json(created.virtualMachine, { status: 201 });
}
