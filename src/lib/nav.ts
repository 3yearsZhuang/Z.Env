// 侧栏、快速跳转和页内操作共用目的地。子页面只高亮对应的主入口。
export const toolPages = ["runtime", "software", "env", "preset", "doctor"] as const;
export type ToolPage = (typeof toolPages)[number];
export type ToolPane = ToolPage | "node" | "python" | "managed" | "snapshot";
export type ToolRequest = { pane: ToolPane; id: number; search?: string };
export type Page =
  ToolPage | "dashboard" | "projects" | "ai" | "ops" | "caches" | "history" | "settings";
export type OpsPane = "services" | "docker" | "containers" | "caches";
export type AiPane = "mcp" | "skill" | "prompt";
export type SettingsPane = "settings-modules" | "settings-general";
export type Tab = Page | ToolPane | OpsPane | AiPane | SettingsPane;
export type Navigate = (target: Tab) => void;

export function quickJumpKey() {
  return /Mac|iPhone|iPad/.test(navigator.platform) ? "⌘ K" : "Ctrl K";
}

export function pageOf(target: Tab): Page {
  switch (target) {
    case "node":
    case "python":
    case "managed":
      return "runtime";
    case "snapshot":
      return "preset";
    case "mcp":
    case "skill":
    case "prompt":
      return "ai";
    case "settings-modules":
    case "settings-general":
      return "settings";
    case "services":
    case "docker":
    case "containers":
      return "ops";
    default:
      return target;
  }
}

export function isToolPane(target: Tab): target is ToolPane {
  return toolPages.some((page) => page === pageOf(target));
}
