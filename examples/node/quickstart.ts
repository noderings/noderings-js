// Order a small server, give it a DNS name, then delete it.
//
//   export NODERINGS_TOKEN=...       # a service account token
//   export NODERINGS_PLAN_ID=...     # an offer's plan ID, from client.marketplace.listProviders
//   export NODERINGS_REGION_ID=...   # the offer's region ID
//   export NODERINGS_SSH_KEY_ID=...  # one of client.sshKey.listSshKeys()
//   export NODERINGS_ZONE_ID=...     # optional: a DNS zone for an A record
//   npx tsx examples/node/quickstart.ts
//
// The server is billed while it exists; on usage-billed (1 vCPU) plans that is a fraction of a
// cent for this run.
import { Distro, NodeRings, OperationStatus } from "noderings";

const client = new NodeRings();

const created = await client.virtualMachine.createVirtualMachine({
  hostname: "quickstart-1",
  planId: process.env.NODERINGS_PLAN_ID,
  regionId: process.env.NODERINGS_REGION_ID,
  distro: Distro.UBUNTU_26_04,
  sshKeyIds: [process.env.NODERINGS_SSH_KEY_ID!],
  tags: ["quickstart"],
});
const id = created.virtualMachine!.id!;
try {
  const vm = await client.waitForVirtualMachineStatus(id, OperationStatus.STARTED);
  console.log(`${vm.hostname} is running: ssh root@${vm.ipv4}`);

  const zoneId = process.env.NODERINGS_ZONE_ID;
  if (zoneId) {
    const rec = await client.dnsRecord.upsertDnsRecord(zoneId, { record: { name: vm.hostname, type: "A", ttl: 300, rdata: [vm.ipv4!] } });
    console.log("A record:", rec.name, rec.rdata);
    await client.dnsRecord.deleteDnsRecord(zoneId, { name: vm.hostname, type: "A" });
  }
} finally {
  await client.virtualMachine.deleteVirtualMachine(id);
  await client.waitForVirtualMachineDeleted(id);
  console.log("deleted");
}
