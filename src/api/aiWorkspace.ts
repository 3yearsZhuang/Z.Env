import { invoke } from "@tauri-apps/api/core";

export const clients = ["codex", "claude", "gemini"] as const;
export type Client = (typeof clients)[number];
export const clientLabels = { codex: "Codex", claude: "Claude Code", gemini: "Gemini CLI" };
export type Category = "mcp" | "skill" | "prompt";
export type Definition =
  | { type: "http"; url: string }
  | { type: "stdio"; command: string; args: string[] }
  | { type: "skill"; description: string; body: string }
  | { type: "prompt"; body: string };

export interface Asset {
  name: string;
  title: string;
  data: Definition;
  clients: Client[];
}

export interface Change {
  asset: Asset;
  remove: boolean;
}

export interface Workspace {
  project: string;
  revision: string;
  assets: Asset[];
  undo: Change | null;
  warnings: string[];
}

export interface Preview {
  id: string;
  project: string;
  files: { path: string; before: string | null; after: string | null }[];
}

export function category(asset: Asset): Category {
  const { type } = asset.data;
  return type === "http" || type === "stdio" ? "mcp" : type;
}

export function selectClient(asset: Asset, client: Client): Asset {
  const next = new Set(asset.clients);
  if (next.has(client)) next.delete(client);
  else next.add(client);
  if (category(asset) === "skill" && next.has("codex")) next.add("gemini");
  return { ...asset, clients: clients.filter((item) => next.has(item)) };
}

export function loadWorkspace(project: string): Promise<Workspace> {
  return invoke("ai_workspace_load", { project });
}

export function previewChange({ project, revision }: Workspace, change: Change): Promise<Preview> {
  return invoke("ai_workspace_preview", { request: { project, revision, change } });
}

export function applyChange(id: string): Promise<void> {
  return invoke("ai_workspace_apply", { id });
}
