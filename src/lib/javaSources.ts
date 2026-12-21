import type { ProviderReport, ProviderId } from "../api/inventory";

/** Java 本轮只接入三类只读来源；安装、卸载与绑定均未开放。 */
export const javaSources: { id: ProviderId; name: string }[] = [
  { id: "mise", name: "mise" },
  { id: "brew", name: "Homebrew" },
  { id: "path", name: "PATH" },
];

export function javaSourceName(id: ProviderId) {
  return javaSources.find((item) => item.id === id)?.name ?? id;
}

export function completeJavaSource(p?: ProviderReport) {
  return Boolean(
    p &&
    p.status === "ok" &&
    !p.error &&
    !p.stale &&
    p.coverage.complete &&
    !p.coverage.truncated &&
    p.coverage.toolIds.includes("java"),
  );
}
