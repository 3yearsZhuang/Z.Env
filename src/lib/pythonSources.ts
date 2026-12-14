import type { ProviderReport, ProviderId } from "../api/inventory";

export const pythonSources: { id: ProviderId; name: string }[] = [
  { id: "mise", name: "mise" },
  { id: "brew", name: "Homebrew" },
  { id: "pyenv", name: "pyenv" },
  { id: "uv", name: "uv" },
  { id: "path", name: "PATH" },
];

export function pythonSourceName(id: ProviderId) {
  return pythonSources.find((item) => item.id === id)?.name ?? id;
}

export function completePythonSource(p?: ProviderReport) {
  return Boolean(
    p &&
    p.status === "ok" &&
    !p.error &&
    !p.stale &&
    p.coverage.complete &&
    !p.coverage.truncated &&
    p.coverage.toolIds.includes("python"),
  );
}
