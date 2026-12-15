import { SearchBinding } from "./WorkspaceSearch";
import { useEffect, useRef, useState } from "react";
import {
  BookOpen,
  Check,
  FileText,
  Pencil,
  Plus,
  RefreshCw,
  Search,
  Server,
  Trash2,
  Undo2,
} from "lucide-react";
import { errorMessage } from "../api";
import {
  category,
  clients,
  clientLabels,
  loadWorkspace,
  selectClient,
  type Asset,
  type Category,
  type Client,
  type Workspace,
} from "../api/aiWorkspace";
import AiAssetDialog, { titles, type Intent } from "./AiAssetDialog";
import { Button } from "./ui/button";
import { WorkspaceChoice, WorkspaceChoices } from "./ui/workspace-choices";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "./ui/select";
import { Panel } from "./ui/panel";
import { Notice } from "./ui/notice";
import { StateBlock } from "./ui/state-block";
import "./AiWorkspace.css";

interface Props {
  project: string;
  kind?: Category;
  setKind?: (kind: Category) => void;
  preview?: boolean;
  agent?: Client;
  onAgentChange?: (client: Client | undefined) => void;
}

const sections = {
  mcp: {
    icon: Server,
    title: "MCP 服务",
    hint: "为工具添加 HTTP 端点或本地启动命令。服务连接和授权由各工具负责。",
  },
  skill: {
    icon: BookOpen,
    title: "Skills",
    hint: "把使用场景和操作步骤写入单个 SKILL.md，按工具分发。",
  },
  prompt: {
    icon: FileText,
    title: "提示词",
    hint: "将项目指令同步到 AGENTS.md、CLAUDE.md 和 GEMINI.md，保留其他手写内容。",
  },
};
const kinds = Object.keys(sections) as Category[];
function newAsset(kind: Category): Asset {
  return {
    title: "",
    name: "",
    clients: [],
    data:
      kind === "mcp"
        ? { type: "http", url: "" }
        : kind === "skill"
          ? { type: "skill", description: "", body: "" }
          : { type: "prompt", body: "" },
  };
}
function detail({ data }: Asset) {
  switch (data.type) {
    case "http":
      return data.url;
    case "stdio":
      return data.command;
    case "skill":
      return data.description;
    case "prompt":
      return data.body.split("\n")[0];
  }
}

export default function AiWorkspace({
  project,
  kind: activeKind,
  setKind: onKindChange,
  preview = false,
  agent,
  onAgentChange,
}: Props) {
  const [loadedWorkspace, setWorkspace] = useState<Workspace | null>(null);
  const workspace = loadedWorkspace?.project === project ? loadedWorkspace : null;
  const [localKind, setLocalKind] = useState<Category>("mcp");
  const kind = activeKind ?? localKind;
  const setKind = onKindChange ?? setLocalKind;
  const [query, setQuery] = useState("");
  const [intent, setIntent] = useState<Intent | null>(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [loading, setLoading] = useState(true);
  const [refresh, setRefresh] = useState(0);
  const [limit, setLimit] = useState(4);
  useEffect(() => {
    setQuery("");
  }, [kind]);
  const activeProject = useRef(project);
  useEffect(() => {
    if (activeProject.current !== project) {
      activeProject.current = project;
      setWorkspace(null);
      setIntent(null);
      setNotice("");
      setQuery("");
      setLimit(4);
    }
    if (!project) return;
    let current = true;
    setError("");
    setLoading(true);
    loadWorkspace(project)
      .then((w) => {
        if (!current) return;
        if (w.project !== project) {
          setWorkspace(null);
          setIntent(null);
          setError("项目目录已变化。返回项目并重新读取配置后再试。");
          return;
        }
        setWorkspace(w);
      })
      .catch((e) => {
        if (current) setError(errorMessage(e));
      })
      .finally(() => {
        if (current) setLoading(false);
      });
    return () => {
      current = false;
    };
  }, [project, refresh]);

  if (!project) return null;
  const disabled = !!error || loading;
  const current = sections[kind];
  const filter = query.trim().toLowerCase();
  const available =
    workspace?.assets.filter((asset) => !agent || asset.clients.includes(agent)) ?? [];
  const items = available.filter((a) => category(a) === kind);
  const filtered = items.filter((a) =>
    (a.title + " " + a.name + " " + detail(a)).toLowerCase().includes(filter),
  );
  const undo = workspace?.undo;
  const reload = () => setRefresh((n) => n + 1);
  const undoAction = undo && (
    <Button
      variant="ghost"
      size="sm"
      disabled={disabled}
      title={undo.asset.title}
      onClick={() => setIntent({ ...undo, mode: "undo" })}
    >
      <Undo2 size={14} />
      撤销上次更改
    </Button>
  );
  return (
    <div className="project-stage ai-view">
      <div className="workspace-bar ai-workflow-toolbar">
        {onAgentChange && (
          <Select
            value={agent ?? "all"}
            onValueChange={(value) => {
              onAgentChange(clients.find((client) => client === value));
              setQuery("");
            }}
          >
            <SelectTrigger aria-label="查看 Agent 配置" size="sm">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">全部 Agent 配置</SelectItem>
              {clients.map((client) => (
                <SelectItem key={client} value={client}>
                  {clientLabels[client]}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        )}
        <Button variant="outline" size="sm" disabled={loading} onClick={reload}>
          <RefreshCw size={14} className={loading ? "workspace-spinner" : ""} />
          刷新
        </Button>
        {undoAction}
      </div>
      {notice && (
        <Notice tone="success" onDismiss={() => setNotice("")}>
          {notice}
        </Notice>
      )}
      {error && (
        <Notice tone="error">
          {error}{" "}
          <button className="link-btn" onClick={reload}>
            重试
          </button>
        </Notice>
      )}
      {!workspace && loading && <StateBlock size="md">正在核对项目配置…</StateBlock>}
      {workspace && (
        <>
          {workspace.warnings.length > 0 && (
            <Notice tone="warn">
              {workspace.warnings.slice(0, limit).map((warning, i) => (
                <span className="ai-warning" key={i}>
                  {warning}
                </span>
              ))}
              {workspace.warnings.length > limit && (
                <button className="link-btn" onClick={() => setLimit(workspace.warnings.length)}>
                  查看全部 {workspace.warnings.length} 项
                </button>
              )}
            </Notice>
          )}
          <WorkspaceChoices label="配置类别">
            {kinds.map((key) => {
              const tab = sections[key];
              const count = available.filter((asset) => category(asset) === key).length;
              return (
                <WorkspaceChoice
                  key={key}
                  label={tab.title}
                  icon={<tab.icon />}
                  summary={count + " 项"}
                  selected={key === kind}
                  aria-controls="ai-config-panel"
                  onClick={() => {
                    setKind(key);
                    setQuery("");
                  }}
                />
              );
            })}
          </WorkspaceChoices>
          <Panel
            id="ai-config-panel"
            className="ai-panel"
            variant="flush"
            spacing="none"
            aria-labelledby="ai-config-title"
          >
            <div className="ai-toolbar ai-config-toolbar">
              <h2 id="ai-config-title">{current.title}</h2>
              <SearchBinding
                scope="ai"
                label="搜索当前配置"
                placeholder="搜索名称或标识"
                value={query}
                change={setQuery}
                standaloneClass="ai-search"
              />
              <Button
                size="sm"
                disabled={disabled}
                onClick={() => setIntent({ asset: newAsset(kind), mode: "create" })}
              >
                <Plus size={15} />
                新建{kind === "mcp" ? "服务" : kind === "skill" ? " Skill" : "提示词"}
              </Button>
            </div>
            {!filtered.length ? (
              <StateBlock
                icon={filter ? Search : current.icon}
                title={
                  filter
                    ? "没有匹配的配置"
                    : agent
                      ? "未向 " + clientLabels[agent] + " 分发此类配置"
                      : "尚未添加" + titles[kind]
                }
                detail={
                  filter
                    ? "请尝试其他名称或标识。"
                    : agent
                      ? "切换为全部 Agent 配置即可查看并分发已有条目。"
                      : current.hint
                }
                action={
                  filter && (
                    <Button variant="outline" size="sm" onClick={() => setQuery("")}>
                      清除搜索
                    </Button>
                  )
                }
              />
            ) : (
              filtered.map((a) => (
                <div key={a.name} className="ai-row">
                  <div className="ai-item">
                    <strong>{a.title}</strong>
                    <code>{a.name}</code>
                    <p title={detail(a)}>{detail(a)}</p>
                  </div>
                  <div className="ai-clients" role="group" aria-label={a.title + " 同步目标"}>
                    {clients.map((client) => (
                      <button
                        key={client}
                        aria-label={a.title + " · " + clientLabels[client]}
                        aria-pressed={a.clients.includes(client)}
                        disabled={
                          disabled ||
                          (kind === "skill" && client === "gemini" && a.clients.includes("codex"))
                        }
                        onClick={() =>
                          setIntent({ asset: selectClient(a, client), mode: "toggle" })
                        }
                      >
                        <span>{a.clients.includes(client) && <Check size={12} />}</span>
                        {clientLabels[client]}
                      </button>
                    ))}
                  </div>
                  <div className="ai-actions">
                    <Button
                      variant="ghost"
                      size="icon-sm"
                      aria-label={"编辑 " + a.title}
                      title="编辑"
                      disabled={disabled}
                      onClick={() => setIntent({ asset: a, mode: "edit" })}
                    >
                      <Pencil size={15} />
                    </Button>
                    <Button
                      variant="danger"
                      size="icon-sm"
                      aria-label={"删除 " + a.title}
                      title="删除"
                      disabled={disabled}
                      onClick={() => setIntent({ asset: a, mode: "remove" })}
                    >
                      <Trash2 size={15} />
                    </Button>
                  </div>
                </div>
              ))
            )}
            <div className="ai-foot">
              <span>
                {items.filter((a) => a.clients.length).length} 项已选工具 ·{" "}
                {items.filter((a) => !a.clients.length).length} 项仅本地
              </span>
            </div>
          </Panel>
          <div className="ai-help">
            <p>
              仅列出 Z.Env
              管理的项目配置。同名外部内容会阻止覆盖。勾选表示同步目标，实际加载状态请在工具中确认。
            </p>
            {kind === "skill" && (
              <p>
                Gemini CLI 也会读取 Codex 的 .agents/skills。单独分发给 Gemini CLI 时使用
                .gemini/skills。
              </p>
            )}
            {kind === "prompt" && (
              <p>工具还可能继承其他指令文件，实际生效内容取决于项目、信任设置与客户端版本。</p>
            )}
          </div>
          {intent && (
            <AiAssetDialog
              workspace={workspace}
              intent={intent}
              preview={preview}
              onClose={() => setIntent(null)}
              onSaved={(message) => {
                setIntent(null);
                setNotice(message);
                reload();
              }}
            />
          )}
        </>
      )}
    </div>
  );
}
