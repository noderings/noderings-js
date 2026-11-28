// Tests against the real NodeRings API: `NODERINGS_TOKEN=... npm run test:live`.
// They create throwaway SSH keys, DNS zones and records, firewall rulesets and cloud-init
// profiles, and delete them again. The virtual machine test is billed (per hour on
// usage-billed plans) and runs only with NODERINGS_TEST_BILLED=1 plus NODERINGS_TEST_PLAN_ID
// and NODERINGS_TEST_REGION_ID.
import { generateKeyPairSync, randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { EdgeVM } from "@edge-runtime/vm";
import { build } from "tsup";
import { describe, expect, it } from "vitest";
import {
  APIError,
  AssetType,
  Distro,
  FirewallAction,
  FirewallDirection,
  FirewallProtocol,
  NodeRings,
  NotFoundError,
  OperationStatus,
} from "../src/index.js";
import { OPERATIONS } from "./operations.js";

const token = process.env.NODERINGS_TOKEN;
const live = describe.skipIf(!token);
const suffix = () => randomUUID().slice(0, 8);
const client = () => new NodeRings({ userAgent: "noderings-js-live-test", baseURL: process.env.NODERINGS_API_URL });

function sshPublicKey(): string {
  const { publicKey } = generateKeyPairSync("ed25519");
  const raw = publicKey.export({ format: "der", type: "spki" }).subarray(-32);
  const part = (b: Buffer) => Buffer.concat([Buffer.from([0, 0, 0, b.length]), b]);
  return `ssh-ed25519 ${Buffer.concat([part(Buffer.from("ssh-ed25519")), part(raw)]).toString("base64")} noderings-js-test`;
}

async function ignore(fn: () => Promise<unknown>) {
  try {
    await fn();
  } catch {
    /* cleanup */
  }
}

live("live API", () => {
  it("reads every GET without an ID", async () => {
    const c = client() as unknown as Record<string, Record<string, () => Promise<unknown>>>;
    const spec = JSON.parse(readFileSync(new URL("../api/openapi.json", import.meta.url), "utf8"));
    const getNoId = new Set<string>();
    for (const [path, methods] of Object.entries<Record<string, { operationId: string }>>(spec.paths)) {
      if (methods.get && !path.includes("{")) getNoId.add(methods.get.operationId);
    }
    const counts: Record<string, number> = {};
    for (const [service, method, oid] of OPERATIONS) {
      if (!getNoId.has(oid)) continue;
      try {
        await c[service]![method]!.call(c[service]);
        counts.ok = (counts.ok ?? 0) + 1;
      } catch (e) {
        if (!(e instanceof APIError)) throw e;
        counts[`HTTP ${e.status}`] = (counts[`HTTP ${e.status}`] ?? 0) + 1;
        expect(e.status < 500 || e.status === 501, `${service}.${method}: ${e.message}`).toBe(true);
      }
    }
    console.log("GET operations without an ID:", counts);
    expect(counts.ok).toBeGreaterThanOrEqual(20);
  });

  it("organization and catalog", async () => {
    const c = client();
    const org = await c.organization.getOrganization();
    expect(org.organization?.id).toBeTruthy();
    const { distros = [] } = await c.metadata.listDistros();
    expect(distros.some((d) => d.distro === Distro.UBUNTU_26_04)).toBe(true);
    const { regions = [] } = await c.marketplace.listAvailableRegions({ filterAssetType: AssetType.VM });
    const r = regions[0]!;
    const { plans = [] } = await c.marketplace.listAvailablePlans({
      filterAssetType: AssetType.VM,
      filterCountry: r.country,
      filterCity: r.city,
    });
    const offers = await c.marketplace.listProviders({
      filterPlanCode: plans[0]!.planCode,
      filterCountry: r.country,
      filterCity: r.city,
      pageSize: 10,
    });
    expect(offers.providers?.length).toBeGreaterThan(0);
  });

  it("SSH key", async () => {
    const c = client();
    const name = `noderings-js-test-${suffix()}`;
    const created = await c.sshKey.createSshKey({ name, publicKey: sshPublicKey() });
    const id = created.sshKey!.id!;
    try {
      expect((await c.sshKey.getSshKey(id)).sshKey?.name).toBe(name);
      const ids: string[] = [];
      for await (const k of c.sshKey.listSshKeysAll({ pageSize: 1 })) ids.push(k.id!);
      expect(ids).toContain(id);
      await c.sshKey.deleteSshKey(id);
      await expect(c.sshKey.getSshKey(id)).rejects.toBeInstanceOf(NotFoundError);
    } finally {
      await ignore(() => c.sshKey.deleteSshKey(id));
    }
  });

  async function records(c: NodeRings, zoneId: string) {
    const name = `sdk-${suffix()}`;
    try {
      const a = await c.dnsRecord.upsertDnsRecord(zoneId, {
        record: { name, type: "A", ttl: 300, rdata: ["203.0.113.10", "203.0.113.11"] },
      });
      expect(a.rdata?.sort()).toEqual(["203.0.113.10", "203.0.113.11"]);
      await c.dnsRecord.upsertDnsRecord(zoneId, { record: { name, type: "TXT", ttl: 300, rdata: ['"made by noderings-js"'] } });
      const listed = await c.dnsRecord.listDnsRecords(zoneId, { name });
      expect(new Set(listed.records?.filter((r) => r.name === name).map((r) => r.type))).toEqual(new Set(["A", "TXT"]));
      for (const type of ["A", "TXT"]) await c.dnsRecord.deleteDnsRecord(zoneId, { name, type });
      const after = await c.dnsRecord.listDnsRecords(zoneId, { name });
      expect(after.records?.filter((r) => r.name === name) ?? []).toEqual([]);
    } finally {
      for (const type of ["A", "TXT"]) await ignore(() => c.dnsRecord.deleteDnsRecord(zoneId, { name, type }));
    }
  }

  it("DNS zone with records", async () => {
    const c = client();
    const created = await c.dnsZone.createDnsZone({ name: `noderings-js-${suffix()}.com` });
    const id = created.zone!.id!;
    try {
      expect(created.zone?.assignedNameservers?.length).toBeGreaterThan(0);
      await records(c, id);
    } finally {
      await c.dnsZone.deleteDnsZone(id, { force: true });
    }
    await expect(c.dnsZone.getDnsZone(id)).rejects.toBeInstanceOf(NotFoundError);
  });

  it.skipIf(!process.env.NODERINGS_TEST_ZONE_ID)("DNS records in an existing zone", async () => {
    await records(client(), process.env.NODERINGS_TEST_ZONE_ID!);
  });

  it("firewall", async () => {
    const c = client();
    const rs = await c.firewall.createFirewallRuleSet({ ruleset: { name: `noderings-js-test-${suffix()}` } });
    const id = rs.ruleset!.id!;
    try {
      const rule = await c.firewall.createFirewallRule(id, {
        rule: {
          action: FirewallAction.ACCEPT,
          direction: FirewallDirection.INGRESS,
          protocol: FirewallProtocol.TCP,
          destinationPorts: "22",
          source: { ips: { ips: ["203.0.113.0/24"] } },
        },
      });
      const rules = [];
      for await (const r of c.firewall.listFirewallRulesAll(id)) rules.push(r);
      expect(rules).toHaveLength(1);
      expect(rules[0]?.rule?.protocol).toBe(FirewallProtocol.TCP);
      const renamed = await c.firewall.updateFirewallRuleSet(id, { ruleset: { name: `noderings-js-renamed-${suffix()}` } });
      expect(renamed.name).toMatch(/^noderings-js-renamed-/);
      await c.firewall.deleteFirewallRule(rule.rule!.id!);
    } finally {
      await c.firewall.deleteFirewallRuleSet(id, { force: true });
    }
  });

  it("cloud-init user data", async () => {
    const c = client();
    const p = await c.cloudInitUserData.createCloudInitUserData({
      name: `noderings-js-test-${suffix()}`,
      userData: "#cloud-config\npackages: [htop]\n",
      description: "noderings-js live test",
    });
    try {
      const u = await c.cloudInitUserData.updateCloudInitUserData(p.id!, {
        name: p.name,
        userData: "#cloud-config\npackages: [htop, jq]\n",
      });
      expect(u.userData).toContain("jq");
    } finally {
      await c.cloudInitUserData.deleteCloudInitUserData(p.id!);
    }
  });

  it("works in the Vercel Edge runtime against the real API", async () => {
    await build({
      entry: { edge: "src/index.ts" },
      format: ["iife"],
      globalName: "NodeRingsSDK",
      outDir: "node_modules/.cache/edge-live",
      platform: "browser",
      silent: true,
      dts: false,
    });
    const vm = new EdgeVM();
    vm.context.TOKEN = token;
    vm.evaluate(readFileSync("node_modules/.cache/edge-live/edge.global.js", "utf8"));
    const out = await vm.evaluate(`(async () => {
      const c = new NodeRingsSDK.NodeRings({ token: TOKEN });
      const org = await c.organization.getOrganization();
      const keys = [];
      for await (const k of c.sshKey.listSshKeysAll({ pageSize: 2 })) keys.push(k.id);
      let notFound = false;
      try { await c.virtualMachine.getVirtualMachine("${randomUUID()}"); } catch (e) { notFound = e instanceof NodeRingsSDK.NotFoundError; }
      return JSON.stringify({ org: !!org.organization.id, keys: Array.isArray(keys), notFound });
    })()`);
    expect(JSON.parse(out)).toEqual({ org: true, keys: true, notFound: true });
  });

  const billed = process.env.NODERINGS_TEST_BILLED === "1" && process.env.NODERINGS_TEST_PLAN_ID && process.env.NODERINGS_TEST_REGION_ID;
  it.skipIf(!billed)("virtual machine lifecycle (billed)", async () => {
    const c = client();
    const cleanup: Array<() => Promise<unknown>> = [];
    const key = await c.sshKey.createSshKey({ name: `noderings-js-vm-${suffix()}`, publicKey: sshPublicKey() });
    cleanup.push(() => c.sshKey.deleteSshKey(key.sshKey!.id!));
    const hostname = `noderings-js-${suffix()}`;
    const start = Date.now();
    const secs = () => `${Math.round((Date.now() - start) / 1000)}s`;
    let vmId = "";
    const wait = { interval: 5_000, timeout: 1_200_000 };
    try {
      const created = await c.virtualMachine.createVirtualMachine({
        hostname,
        planId: process.env.NODERINGS_TEST_PLAN_ID,
        regionId: process.env.NODERINGS_TEST_REGION_ID,
        distro: Distro.UBUNTU_26_04,
        sshKeyIds: [key.sshKey!.id!],
        tags: ["noderings-js-test"],
      });
      vmId = created.virtualMachine!.id!;
      console.log(`created ${hostname} (${vmId})`);
      const vm = await c.waitForVirtualMachineStatus(vmId, OperationStatus.STARTED, wait);
      console.log(`started after ${secs()}, IPv4 ${!!vm.ipv4}`);
      expect(vm.hostname).toBe(hostname);

      await c.virtualMachine.stopVirtualMachine(vmId);
      await c.waitForVirtualMachineStatus(vmId, OperationStatus.STOPPED, wait);
      await c.virtualMachine.startVirtualMachine(vmId);
      await c.waitForVirtualMachineStatus(vmId, OperationStatus.STARTED, wait);
      await c.virtualMachine.restartVirtualMachine(vmId);
      await c.waitForVirtualMachineStatus(vmId, [OperationStatus.STARTED, OperationStatus.RESTARTED], wait);
      console.log(`stop, start and restart done after ${secs()}`);

      const tagged = await c.virtualMachine.updateVirtualMachine(vmId, { addTags: ["sdk"], removeTags: ["noderings-js-test"] });
      expect(tagged.tags).toEqual(["sdk"]);

      const snap = await c.snapshot.createSnapshot(vmId, { description: "noderings-js test" });
      const snaps = [];
      for await (const s of c.snapshot.listSnapshotsAll(vmId)) snaps.push(s);
      expect(snaps.length).toBeGreaterThan(0);
      try {
        await c.snapshot.deleteSnapshot(vmId, snap.snapshot!.id!);
      } catch (e) {
        if (!(e instanceof APIError && e.isBusy)) throw e;
      }

      const rs = await c.firewall.createFirewallRuleSet({ ruleset: { name: `noderings-js-vm-${suffix()}` } });
      cleanup.push(() => c.firewall.deleteFirewallRuleSet(rs.ruleset!.id!, { force: true }));
      await c.virtualMachine.attachVmFirewall(vmId, { rulesetId: rs.ruleset!.id! });
      expect((await c.virtualMachine.getVirtualMachine(vmId)).firewallRulesetId).toBe(rs.ruleset!.id);

      await c.virtualMachine.deleteVirtualMachine(vmId);
      await c.waitForVirtualMachineDeleted(vmId, wait);
      console.log(`whole lifecycle took ${secs()}`);
      vmId = "";
    } finally {
      if (vmId) {
        await ignore(() => c.virtualMachine.deleteVirtualMachine(vmId));
        await ignore(() => c.waitForVirtualMachineDeleted(vmId, { timeout: 300_000 }));
      }
      for (const fn of cleanup.reverse()) {
        for (let i = 0; i < 10; i++) {
          try {
            await fn();
            break;
          } catch (e) {
            if (!(e instanceof APIError && e.isBusy)) break;
            await new Promise((r) => setTimeout(r, 10_000));
          }
        }
      }
    }
  });
});
