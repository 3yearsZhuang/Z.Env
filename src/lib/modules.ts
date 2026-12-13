import { createContext, useContext } from "react";
import { invoke } from "@tauri-apps/api/core";
import type { Tab } from "./nav";
import { isToolPane } from "./nav";

export const allModules = { development: true, ai: true, containers: true, maintenance: true };
export type Selection = typeof allModules;
export type ModuleId = keyof Selection;
export const ids = Object.keys(allModules) as ModuleId[];
export interface ModuleCatalog {
  schemaVersion: 1;
  revision: number;
  platform: string;
  firstRun: boolean;
  enabled: Selection;
  modules: {
    id: ModuleId;
    name: string;
    description: string;
    requirements: string;
    access: string;
  }[];
}
function checked(c: ModuleCatalog) {
  if (
    c?.schemaVersion !== 1 ||
    !Number.isSafeInteger(c.revision) ||
    c.revision < 0 ||
    typeof c.platform !== "string" ||
    typeof c.firstRun !== "boolean" ||
    !Array.isArray(c.modules) ||
    c.modules.length !== ids.length ||
    !ids.every(
      (id) =>
        typeof c.enabled?.[id] === "boolean" &&
        c.modules.some(
          (m) =>
            m?.id === id &&
            [m.name, m.description, m.requirements, m.access].every(
              (v) => typeof v === "string" && v.length > 0,
            ),
        ),
    )
  )
    throw new Error("模块清单无效，请重新读取。");
  return c;
}
export async function moduleCatalog() {
  return checked(await invoke<ModuleCatalog>("module_catalog"));
}
export async function saveModules(revision: number, enabled: Selection) {
  const next = checked(await invoke<ModuleCatalog>("module_save", { revision, enabled }));
  if (next.revision <= revision || !sameSelection(next.enabled, enabled))
    throw new Error("设置未能保存，请重新读取。");
  return next;
}
export const sameSelection = (a: Selection, b: Selection) => ids.every((id) => a[id] === b[id]);
interface ModuleState {
  catalog?: ModuleCatalog;
  enabled: Selection;
  save?: (enabled: Selection) => Promise<void>;
  preview?: boolean;
}
export const Modules = createContext<ModuleState>({ enabled: allModules });
export function useModules() {
  return useContext(Modules);
}
export function visible(tab: Tab, enabled: Selection) {
  if (isToolPane(tab)) return enabled.development;
  switch (tab) {
    case "ai":
    case "skill":
    case "mcp":
    case "prompt":
      return enabled.ai;
    case "docker":
    case "containers":
      return enabled.containers;
    case "caches":
    case "services":
      return enabled.maintenance;
    case "ops":
      return enabled.containers || enabled.maintenance;
    default:
      return true;
  }
}
export function opsTitle(enabled: Selection) {
  return !enabled.containers ? "本地服务" : !enabled.maintenance ? "容器管理" : "服务与容器";
}
