import { describe, expect, it } from "vitest";
import node from "../../fixtures/inventory/contract-v1.json";
import python from "../../fixtures/python-inventory/contract-v1.json";
import type { InventorySnapshot } from "../api/inventory";
import { knownReferences, reviewInstallations, reviewLifetime } from "./installationReview";

const now = 1_800_000_000_000;
function fresh(input: unknown = node.expectedSnapshot) {
  const snapshot = structuredClone(input) as InventorySnapshot;
  snapshot.observedAt = now;
  snapshot.providers.forEach((p) => {
    p.observedAt = now;
  });
  return snapshot;
}

describe("安装路径核对", () => {
  it("保留不同架构，不把相同规范路径的 PATH 别名当作第二个安装", () => {
    const current = fresh();
    const result = reviewInstallations(current, "node", now);
    expect(result.rows).toHaveLength(2);
    expect(result.rows.map((r) => r.architecture)).toEqual(["arm64", "x86_64"]);
    expect(result.rows[0].onPath).toBe(true);
    expect(result.groups).toHaveLength(0);
    expect(result.incomplete).toBe(true);
    expect(current).toEqual(fresh());
  });

  it("不同版本和同文件的多入口均不列入同版本核对", () => {
    const snapshot = fresh(python);
    const result = reviewInstallations(snapshot, "python", now);
    expect(result.incomplete).toBe(false);
    expect(result.rows).toHaveLength(2);
    expect(result.rows[0].onPath).toBe(true);
    expect(result.groups).toEqual([]);
    snapshot.installations.push(structuredClone(snapshot.installations[0]));
    expect(reviewInstallations(snapshot, "python", now).rows).toHaveLength(2);
  });

  it("相同版本和架构的不同规范路径并排列出；伪造别名不能吞并另一个真实路径", () => {
    const snapshot = fresh(python);
    snapshot.installations[1] = JSON.parse(
      JSON.stringify(snapshot.installations[1]).replace(/3\.12\.9/g, "3.13.8"),
    );
    snapshot.aliases[0].targetInstallationId = snapshot.installations[1].installationId;
    const result = reviewInstallations(snapshot, "python", now);
    expect(result.groups).toHaveLength(1);
    expect(result.groups[0].map((r) => r.onPath)).toEqual([true, false]);
    expect(result.groups[0].map((r) => r.entries[0].providerPackage.providerId)).toEqual([
      "mise",
      "pyenv",
    ]);
  });

  it("架构未知仅可核对记录，不能按版本并组", () => {
    const snapshot = fresh(python);
    const item = snapshot.installations[1];
    item.architecture = null;
    item.installationId = item.installationId.replace("5:arm64;", "-;");
    snapshot.installations[1] = JSON.parse(JSON.stringify(item).replace(/3\.12\.9/g, "3.13.8"));
    const result = reviewInstallations(snapshot, "python", now);
    expect(result.rows).toHaveLength(2);
    expect(result.groups).toEqual([]);
    expect(result.incomplete).toBe(true);
  });

  it.each([
    "过期",
    "未知健康",
    "记录身份冲突",
    "旧来源",
    "超时",
    "不完整",
    "重复来源",
    "被截断",
    "错误工具",
  ])("%s 时排除不可靠记录，不以 PATH 替代管理器", (reason) => {
    const snapshot = fresh(python);
    const item = snapshot.installations[0];
    const report = snapshot.providers[0];
    if (reason === "过期") item.stale = true;
    if (reason === "未知健康") item.health = "unverified";
    if (reason === "记录身份冲突") item.canonicalExecutablePath = "/wrong";
    if (reason === "旧来源") report.observedAt -= reviewLifetime;
    if (reason === "超时") report.status = "timeout";
    if (reason === "不完整") report.coverage.complete = false;
    if (reason === "重复来源") snapshot.providers.push(report);
    if (reason === "被截断") report.coverage.truncated = true;
    if (reason === "错误工具") report.coverage.toolIds = ["node"];
    const result = reviewInstallations(snapshot, "python", now);
    expect(result.incomplete).toBe(true);
    expect(result.rows.map((row) => row.version)).toEqual(["3.12.9"]);
  });

  it("拒绝已过期或时钟倒退的快照", () => {
    for (const time of [now + reviewLifetime, now - 1]) {
      expect(reviewInstallations(fresh(python), "python", time)).toMatchObject({
        expired: true,
        rows: [],
      });
    }
  });

  it("同一版本的绑定只匹配对应来源、原生包、定位符或确切 Python 身份", () => {
    const rows = reviewInstallations(fresh(), "node", now).rows;
    const a = rows[0].entries[0];
    const nodeRef = {
      bindingId: "id",
      providerPackage: a.providerPackage,
      version: rows[0].version,
      locator: a.locator,
      scope: "project",
      state: "pending",
      strategy: "direct",
      configurationPath: "/fixture/node.toml",
    } as const;
    expect(knownReferences(rows[0], { node: [nodeRef] })).toEqual([
      "项目绑定待确认：/fixture/node.toml",
    ]);
    expect(knownReferences(rows[1], { node: [nodeRef] })).toEqual([]);
    expect(
      knownReferences(rows[0], {
        node: [{ ...nodeRef, providerPackage: { ...nodeRef.providerPackage, packageId: "node" } }],
      }),
    ).toEqual([]);
    const row = reviewInstallations(fresh(python), "python", now).rows[0];
    const ref = {
      bindingId: "id",
      installationId: row.entries[0].installationId,
      version: row.version,
      locator: row.entries[0].locator,
      configPath: "/fixture/python.toml",
      scope: "global",
      state: "bound",
    } as const;
    expect(knownReferences(row, { python: [ref] })).toEqual(["全局绑定：/fixture/python.toml"]);
    expect(knownReferences(row, { python: [{ ...ref, installationId: "other" }] })).toEqual([]);
  });
});
