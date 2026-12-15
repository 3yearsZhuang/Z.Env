import { useEffect, useRef, useState } from "react";
import { Check, ChevronRight, Server, Terminal } from "lucide-react";
import { errorMessage } from "../api";
import {
  applyChange,
  category,
  clientLabels,
  clients,
  previewChange,
  selectClient,
  type Asset,
  type Change,
  type Definition,
  type Preview,
  type Workspace,
} from "../api/aiWorkspace";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "./ui/dialog";
import { Button } from "./ui/button";
import { Input } from "./ui/input";
import { Notice } from "./ui/notice";

export const titles = { mcp: "MCP 服务", skill: "Skill", prompt: "提示词" };
export type Intent = {
  asset: Asset;
  mode: "create" | "edit" | "remove" | "toggle" | "undo";
  remove?: boolean;
};
interface Props {
  workspace: Workspace;
  intent: Intent;
  onClose: () => void;
  onSaved: (message: string) => void;
  preview: boolean;
}

function DefinitionFields({
  data,
  update,
  switchTransport,
}: {
  data: Definition;
  update: (data: Definition) => void;
  switchTransport: () => void;
}) {
  if (data.type === "skill" || data.type === "prompt") {
    const skill = data.type === "skill";
    return (
      <>
        {skill && (
          <label>
            使用场景
            <Input
              required
              maxLength={512}
              placeholder="例如，审查合并请求、检查测试覆盖率时使用"
              value={data.description}
              onChange={(e) => update({ ...data, description: e.target.value })}
            />
          </label>
        )}
        <label>
          {skill ? "技能正文" : "项目指令"}
          <textarea
            className="input"
            rows={skill ? 6 : 8}
            required
            spellCheck={false}
            value={data.body}
            placeholder={
              skill
                ? "使用 Markdown 描述执行步骤。名称和说明会自动写入 SKILL.md 文件头。"
                : "例如，提交代码前先运行项目测试，并在回复中列出未验证项。"
            }
            onChange={(e) => update({ ...data, body: e.target.value })}
          />
        </label>
      </>
    );
  }
  return (
    <>
      <div className="ai-transports" role="group" aria-label="传输方式">
        <button
          type="button"
          aria-pressed={data.type === "http"}
          onClick={() => data.type !== "http" && switchTransport()}
        >
          <Server size={15} /> HTTP
        </button>
        <button
          type="button"
          aria-pressed={data.type === "stdio"}
          onClick={() => data.type !== "stdio" && switchTransport()}
        >
          <Terminal size={15} /> 本地命令
        </button>
      </div>
      {data.type === "http" ? (
        <label>
          Streamable HTTP 地址
          <Input
            type="url"
            required
            placeholder="https://example.com/mcp"
            value={data.url}
            onChange={(e) => update({ ...data, url: e.target.value })}
          />
        </label>
      ) : (
        <>
          <label>
            可执行文件
            <Input
              required
              value={data.command}
              placeholder="例如 uvx 或绝对路径"
              onChange={(e) => update({ ...data, command: e.target.value })}
            />
          </label>
          <label>
            启动参数，每行一个
            <textarea
              className="input"
              rows={3}
              spellCheck={false}
              value={data.args.join("\n")}
              onChange={(e) =>
                update({ ...data, args: e.target.value ? e.target.value.split("\n") : [] })
              }
            />
          </label>
        </>
      )}
      <p>仅写入配置。工具加载时可能运行命令或连接远端，请核对来源。请勿填写令牌、密码或密钥。</p>
    </>
  );
}

export default function AiAssetDialog({ workspace, intent, onClose, onSaved, preview }: Props) {
  const [draft, setDraft] = useState(intent.asset);
  const alternateTransport = useRef<Definition>(
    intent.asset.data.type === "http"
      ? { type: "stdio", command: "", args: [] }
      : { type: "http", url: "" },
  );
  const [error, setError] = useState("");
  const [plan, setPlan] = useState<Preview | null>(null);
  const [busy, setBusy] = useState<"preview" | "write" | null>(null);
  const [discard, setDiscard] = useState(false);
  const guard = useRef(false);
  const opener = useRef(document.activeElement);
  const kind = category(draft);
  const editing = intent.mode === "edit" || intent.mode === "create";
  const remove = intent.mode === "remove" || !!intent.remove;
  const dirty = editing && JSON.stringify(draft) !== JSON.stringify(intent.asset);
  const heading = {
    create: "新建",
    edit: "编辑",
    toggle: "调整同步范围",
    remove: "删除",
    undo: "撤销上次更改",
  }[intent.mode];
  const change: Change = { asset: draft, remove };
  const close = () => {
    if (guard.current) return;
    if (discard) {
      setDiscard(false);
      return;
    }
    if (dirty) {
      setDiscard(true);
      return;
    }
    onClose();
  };
  const bodyRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (bodyRef.current) bodyRef.current.scrollTop = 0;
  }, [plan, discard, error]);

  async function review() {
    if (guard.current) return;
    if (
      intent.mode === "create" &&
      workspace.assets.some((a) => category(a) === kind && a.name === draft.name)
    ) {
      setError("该标识已存在，请使用其他标识或编辑已有条目。");
      return;
    }
    guard.current = true;
    setBusy("preview");
    setError("");
    try {
      const next = await previewChange(workspace, change);
      if (next.project !== workspace.project) {
        setPlan(null);
        setError("预览的项目目录与当前目录不一致，未应用变更。");
        return;
      }
      setPlan(next);
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      guard.current = false;
      setBusy(null);
    }
  }

  async function commit() {
    if (!plan || plan.project !== workspace.project || guard.current || preview) return;
    guard.current = true;
    setBusy("write");
    setError("");
    try {
      await applyChange(plan.id);
      const note = plan.files.length
        ? "已更新 " + plan.files.length + " 个项目文件。请在目标工具中重新加载并核对。"
        : "已更新本地配置库。";
      onSaved(note);
    } catch (e) {
      setPlan(null);
      setError(errorMessage(e));
    } finally {
      guard.current = false;
      setBusy(null);
    }
  }

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) close();
      }}
    >
      <DialogContent
        className="ai-dialog w-[600px] p-0"
        showClose={!busy}
        onCloseAutoFocus={(event) => {
          if (opener.current instanceof HTMLElement && opener.current.isConnected) {
            event.preventDefault();
            opener.current.focus({ preventScroll: true });
          }
        }}
      >
        <div className="dialog-head">
          <DialogTitle>
            {discard
              ? "放弃未保存的修改？"
              : plan
                ? "确认配置变更"
                : heading +
                  (editing || (remove && intent.mode !== "undo") ? " " + titles[kind] : "")}
          </DialogTitle>
          <DialogDescription>
            {discard
              ? "关闭后不会保存这次编辑。"
              : plan || !editing
                ? draft.title + " · " + workspace.project
                : "仅管理当前项目。内容以明文保存在本机，请勿填写密钥。"}
          </DialogDescription>
        </div>
        {!discard && (
          <div className="dialog-body" ref={bodyRef}>
            {error && <Notice tone="error">{error}</Notice>}
            {plan ? (
              <>
                <p>
                  {remove ? "删除本地条目并移除以下受管内容。" : "保存到此项目的本地配置库。"}
                  {plan.files.length ? "仅展示本条目的变更。" : "本次不修改项目文件。"}
                  {plan.files.some((file) => file.path.endsWith(".json")) &&
                    "JSON 文件会重新排版。"}
                </p>
                {plan.files.map((file) => (
                  <section className="ai-diff" key={file.path}>
                    <h3>
                      <span>
                        {file.before === null ? "新增" : file.after === null ? "移除" : "更新"}
                      </span>
                      <code>{file.path}</code>
                    </h3>
                    {file.before !== null && (
                      <div className="ai-before">
                        <span>原内容</span>
                        <pre>{file.before}</pre>
                      </div>
                    )}
                    {file.after !== null && (
                      <div className="ai-after">
                        <span>新内容</span>
                        <pre>{file.after}</pre>
                      </div>
                    )}
                  </section>
                ))}
                {preview && <Notice>浏览器预览不写入文件。请在桌面应用中确认。</Notice>}
                {!preview && plan.files.length > 0 && (
                  <p>
                    确认后将写入项目目录。请检查版本控制范围，目标工具可能还需要授信、重启或单独授权。
                  </p>
                )}
              </>
            ) : (
              <form
                id="ai-asset-form"
                onSubmit={(e) => {
                  e.preventDefault();
                  void review();
                }}
              >
                <fieldset disabled={!!busy}>
                  {editing ? (
                    <>
                      <div className="ai-names">
                        <label>
                          名称
                          <Input
                            required
                            autoFocus
                            maxLength={80}
                            placeholder="例如，项目审查"
                            value={draft.title}
                            onChange={(e) => setDraft({ ...draft, title: e.target.value })}
                          />
                        </label>
                        <label>
                          标识
                          <Input
                            required
                            disabled={intent.mode === "edit"}
                            pattern="[a-z0-9]+(-[a-z0-9]+)*"
                            title="使用小写字母、数字和连接符"
                            maxLength={64}
                            value={draft.name}
                            placeholder="project-review"
                            onChange={(e) => setDraft({ ...draft, name: e.target.value })}
                          />
                        </label>
                      </div>
                      <DefinitionFields
                        data={draft.data}
                        update={(data) => setDraft({ ...draft, data })}
                        switchTransport={() => {
                          const data = alternateTransport.current;
                          alternateTransport.current = draft.data;
                          setDraft({ ...draft, data });
                        }}
                      />
                    </>
                  ) : (
                    <p>
                      {remove
                        ? "将从本地配置库删除这条记录，并移除之前同步到项目的内容。"
                        : "请预览本次同步的目标与内容。已有的其他配置将保留。"}
                    </p>
                  )}
                  {!remove && (
                    <div>
                      <strong>同步到</strong>
                      <div className="ai-clients" role="group" aria-label="同步到">
                        {clients.map((client) => (
                          <button
                            type="button"
                            key={client}
                            aria-pressed={draft.clients.includes(client)}
                            disabled={
                              !editing ||
                              (client === "gemini" &&
                                kind === "skill" &&
                                draft.clients.includes("codex"))
                            }
                            onClick={() => setDraft(selectClient(draft, client))}
                          >
                            <span>{draft.clients.includes(client) && <Check size={13} />}</span>
                            {clientLabels[client]}
                          </button>
                        ))}
                      </div>
                      <p>
                        {!draft.clients.length
                          ? "只保留本地条目，移除之前同步到项目的受管内容。"
                          : kind === "skill"
                            ? "Codex 和 Gemini CLI 共用 .agents/skills。单选 Gemini CLI 时使用 .gemini/skills。仅支持单文件技能。"
                            : kind === "prompt"
                              ? "以独立区块写入 AGENTS.md、CLAUDE.md 或 GEMINI.md，保留已有指令。"
                              : "项目级 MCP 配置可能需要在工具中另行授权。Z.Env 不会启动服务。"}
                      </p>
                    </div>
                  )}
                </fieldset>
              </form>
            )}
          </div>
        )}
        <div className="dialog-foot">
          {discard ? (
            <>
              <Button variant="secondary" onClick={() => setDiscard(false)}>
                继续编辑
              </Button>
              <Button variant="danger" onClick={onClose}>
                放弃修改
              </Button>
            </>
          ) : plan ? (
            <>
              <Button variant="secondary" disabled={!!busy} onClick={() => setPlan(null)}>
                返回
              </Button>
              <Button disabled={!!busy || preview} onClick={() => void commit()}>
                {busy ? "正在写入…" : remove ? "确认删除" : "确认保存"}
              </Button>
            </>
          ) : (
            <>
              <Button variant="secondary" disabled={!!busy} onClick={close}>
                取消
              </Button>
              <Button type="submit" form="ai-asset-form" disabled={!!busy}>
                {busy ? "正在检查…" : "预览变更"}
                <ChevronRight size={15} />
              </Button>
            </>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}
