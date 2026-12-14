import type { Installation, InventorySnapshot, ProviderId } from "../api/inventory";
import { inventoryIdentity } from "../api/installationIdentity";
import type { BindingSummary } from "../api/operationPlan";
import type { PythonBinding } from "../api/pythonProject";
import type { InventoryTool } from "./inventoryNavigation";

const providers: Record<InventoryTool, ProviderId[]> = {
  node: ["mise", "brew", "nvm", "path"],
  python: ["mise", "brew", "pyenv", "uv", "path"],
};

// 只限制提示的有效期，不授予安装、绑定或卸载权限。
export const reviewLifetime = 120_000;
export interface RuntimePath {
  canonical: string;
  version: string;
  architecture: string | null;
  platform: string;
  entries: Installation[];
  onPath: boolean;
}
export type References = { node: BindingSummary[] } | { python: PythonBinding[] };

function validated(item: Installation, tool: InventoryTool) {
  const id = inventoryIdentity(item.installationId);
  const pkg = item.providerPackage;
  return (
    id &&
    pkg &&
    id.tool === tool &&
    item.toolId === tool &&
    providers[tool].includes(pkg.providerId) &&
    id.provider === pkg.providerId &&
    id.packageId === pkg.packageId &&
    id.kind === pkg.kind &&
    id.platform === pkg.platform &&
    id.locator === item.locator &&
    id.executable === item.executablePath &&
    id.canonical === item.canonicalExecutablePath &&
    id.version === item.version &&
    id.architecture === item.architecture &&
    id.canonical &&
    /^(?:\/|[A-Za-z]:[\\/]|\\\\)/.test(id.canonical)
  );
}

/** 同一个规范可执行路径只计一次。入口与来源保留，不通过版本号推断别名。 */
export function reviewInstallations(snapshot: InventorySnapshot, tool: InventoryTool, now: number) {
  const fresh = (time: number) =>
    Number.isSafeInteger(time) && time > 0 && time <= now && now - time < reviewLifetime;
  const expired = !fresh(snapshot.observedAt);
  const rows: RuntimePath[] = [];
  const groups = new Map<string, RuntimePath[]>();
  if (
    expired ||
    snapshot.schemaVersion !== 1 ||
    !Array.isArray(snapshot.providers) ||
    !Array.isArray(snapshot.installations)
  ) {
    return { rows, groups: [], incomplete: true, expired };
  }
  const complete = new Set(
    providers[tool].filter((provider) => {
      const reports = snapshot.providers.filter((r) => r?.providerId === provider);
      const report = reports[0];
      return (
        reports.length === 1 &&
        report.status === "ok" &&
        report.stale === false &&
        report.error === null &&
        report.coverage?.complete === true &&
        report.coverage.truncated === false &&
        report.coverage.toolIds?.includes(tool) &&
        fresh(report.observedAt)
      );
    }),
  );
  let incomplete = complete.size !== providers[tool].length;
  const paths = new Map<string, Installation[]>();
  for (const item of snapshot.installations) {
    if (!item || !validated(item, tool) || item.stale !== false) {
      incomplete = true;
      continue;
    }
    const key = JSON.stringify([item.providerPackage.platform, item.canonicalExecutablePath]);
    const entries = paths.get(key) ?? [];
    entries.push(item);
    paths.set(key, entries);
  }
  for (const entries of paths.values()) {
    const managed = entries.filter((i) => i.providerPackage.providerId !== "path");
    if (!managed.length) continue;
    const first = managed[0];
    const { version, architecture, canonicalExecutablePath, providerPackage } = first;
    if (
      !canonicalExecutablePath ||
      !version ||
      !/^(?:0|[1-9]\d{0,9})(?:\.(?:0|[1-9]\d{0,9})){2}$/.test(version) ||
      managed.some(
        (i) =>
          i.health !== "healthy" ||
          !complete.has(i.providerPackage.providerId) ||
          i.version !== version ||
          i.architecture !== architecture,
      ) ||
      entries.some(
        (i) =>
          (i.version !== null && i.version !== version) ||
          (i.architecture !== null && i.architecture !== architecture),
      )
    ) {
      incomplete = true;
      continue;
    }
    const row: RuntimePath = {
      canonical: canonicalExecutablePath,
      version,
      architecture,
      platform: providerPackage.platform,
      entries: managed,
      onPath: entries.some((i) => i.providerPackage.providerId === "path" && complete.has("path")),
    };
    rows.push(row);
    if (!architecture || !["x86_64", "arm64", "x86", "arm"].includes(architecture)) {
      incomplete = true;
      continue;
    }
    const key = JSON.stringify([version, architecture, providerPackage.platform]);
    const group = groups.get(key) ?? [];
    group.push(row);
    groups.set(key, group);
  }
  // 同版本同架构仅值得并排核对，不能证明构建、项目依赖和隔离用途相同。
  return { rows, groups: [...groups.values()].filter((g) => g.length > 1), incomplete, expired };
}

/** 只关联 Z.Env 的明确绑定。未匹配不能解释为没有外部引用。 */
export function knownReferences(row: RuntimePath, refs: References) {
  if ("python" in refs) {
    return refs.python
      .filter((b) =>
        row.entries.some(
          (i) =>
            b.installationId === i.installationId &&
            b.locator === i.locator &&
            b.version === i.version,
        ),
      )
      .map((b) => (b.scope === "project" ? "项目" : "全局") + "绑定：" + b.configPath);
  }
  return refs.node
    .filter((b) =>
      row.entries.some(
        (i) =>
          b.version === i.version &&
          b.locator === i.locator &&
          b.providerPackage?.providerId === i.providerPackage.providerId &&
          b.providerPackage.packageId === i.providerPackage.packageId &&
          b.providerPackage.platform === i.providerPackage.platform &&
          b.providerPackage.kind === i.providerPackage.kind,
      ),
    )
    .map(
      (b) =>
        (b.scope === "project" ? "项目" : b.scope === "global" ? "全局" : "登记") +
        (b.state === "bound" ? "绑定" : "绑定待确认") +
        (b.configurationPath ? "：" + b.configurationPath : ""),
    );
}
