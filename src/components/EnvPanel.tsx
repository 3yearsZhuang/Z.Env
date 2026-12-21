import { SearchBinding } from "./WorkspaceSearch";
import { useLayoutEffect, useRef, useState } from "react";
import { Plus, RefreshCw, Terminal, Variable } from "lucide-react";
import { envCenterRemove, envCenterSet, errorMessage, type EnvCenterSnapshot } from "../api";
import { confirmWrite } from "../lib/confirm";
import { Notice } from "./ui/notice";
import { StateBlock } from "./ui/state-block";
import { Button } from "./ui/button";
import { Input } from "./ui/input";
import { WorkspaceChoice, WorkspaceChoices } from "./ui/workspace-choices";
import "./ui/sheet.css";
import "./EnvPanel.css";

const SYSTEM_ENV_RENDER_LIMIT = 80;

interface Props {
  snap: EnvCenterSnapshot | null;
  reload: () => void;
  readError?: string;
  loading?: boolean;
}

export default function EnvPanel({ snap, reload, readError, loading }: Props) {
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  const [newKey, setNewKey] = useState("");
  const [newValue, setNewValue] = useState("");
  const [editing, setEditing] = useState<string | null>(null);
  const [editingRevision, setEditingRevision] = useState("");
  const [editValue, setEditValue] = useState("");
  const [scope, setScope] = useState<"global" | "process">("global");
  const [sysFilter, setSysFilter] = useState("");
  const [limit, setLimit] = useState(SYSTEM_ENV_RENDER_LIMIT);
  const stale = !!editing && !!snap && editingRevision !== snap.revision;
  const blocked = busy || loading || !!readError || !snap || stale;
  const duplicate = snap?.entries.some((entry) => entry.key === newKey.trim());
  const keyNodes = useRef(new Map<string, HTMLElement>());
  const locator = useRef<symbol | undefined>(undefined);
  const frame = Symbol();
  useLayoutEffect(() => {
    locator.current = frame;
    return () => {
      if (locator.current === frame) locator.current = undefined;
    };
  });
  const uniqueRows = new Map<string, boolean>();
  for (const entry of snap?.entries ?? []) {
    uniqueRows.set(entry.key, !uniqueRows.has(entry.key));
  }

  function locate(key: string, control: HTMLButtonElement) {
    if (
      locator.current !== frame ||
      blocked ||
      editing ||
      !uniqueRows.get(key) ||
      document.hidden ||
      !control.isConnected ||
      control.closest("[hidden], [inert], details:not([open])")
    )
      return;
    const target = keyNodes.current.get(key);
    if (!target?.isConnected || target.closest("[hidden], [inert], details:not([open])")) return;
    target.focus({ preventScroll: true });
    if (document.activeElement === target) target.scrollIntoView?.({ block: "nearest" });
  }

  async function handleSet(key: string, value: string) {
    if (blocked) return;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      setNotice(await envCenterSet(key, value, editing ? editingRevision : snap.revision));
      setEditing(null);
      reload();
      return true;
    } catch (e) {
      setError(errorMessage(e));
      return false;
    } finally {
      setBusy(false);
    }
  }

  async function handleRemove(key: string) {
    if (blocked) return;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      if (
        !(await confirmWrite(
          `从全局 mise 配置中删除 ${key}？已接入 mise 的终端和项目都会受到影响。`,
          { title: "删除环境变量", okLabel: "删除" },
        ))
      )
        return;
      setNotice(await envCenterRemove(key, snap.revision));
      reload();
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  async function handleAdd() {
    const key = newKey.trim();
    if (!key || duplicate || editing || blocked) return;
    if (await handleSet(key, newValue)) {
      setNewKey("");
      setNewValue("");
    }
  }

  const query = sysFilter.trim().toLowerCase();
  const sysFiltered = (snap?.systemEnv ?? []).filter(
    (v) => !query || v.key.toLowerCase().includes(query) || v.value.toLowerCase().includes(query),
  );

  return (
    <>
      {readError && (
        <Notice tone="error">
          读取全局变量失败。{readError}
          {snap && " 下方保留上次结果，刷新后可编辑。"}
          <Button variant="link" size="sm" onClick={reload} disabled={loading}>
            重试
          </Button>
        </Notice>
      )}
      {error && (
        <Notice tone="warn" onDismiss={() => setError("")}>
          {error}
        </Notice>
      )}
      {stale && (
        <Notice tone="warn">
          编辑期间全局配置有变动，已停止保存。请核对最新内容后重新编辑。
          <Button variant="link" size="sm" onClick={() => setEditing(null)}>
            结束本次编辑
          </Button>
        </Notice>
      )}
      {notice && (
        <Notice tone="success" onDismiss={() => setNotice("")}>
          {notice}
        </Notice>
      )}
      {!snap && loading && <StateBlock size="md">正在读取全局变量…</StateBlock>}

      {snap && (
        <>
          <WorkspaceChoices label="选择变量范围">
            <WorkspaceChoice
              label="全局环境变量"
              icon={<Variable />}
              summary={`${snap.entries.length} 项 · 可读写`}
              selected={scope === "global"}
              aria-controls="env-global-panel"
              onClick={() => setScope("global")}
            />
            <WorkspaceChoice
              label="应用进程变量"
              icon={<Terminal />}
              summary={`${snap.systemEnv.length} 项 · 只读`}
              selected={scope === "process"}
              aria-controls="env-process-panel"
              onClick={() => setScope("process")}
            />
          </WorkspaceChoices>

          {scope === "global" ? (
            <section className="sheet env-panel" id="env-global-panel" aria-label="全局环境变量">
              <div className="sheet-head">
                <h2>全局环境变量</h2>
                <div className="sheet-actions">
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={reload}
                    disabled={loading || busy || !!editing}
                  >
                    <RefreshCw
                      size={14}
                      className={loading ? "state-spinning" : undefined}
                      aria-hidden="true"
                    />
                    刷新
                  </Button>
                </div>
              </div>
              <div className="sheet-body">
                <p className="env-file">
                  <code>{snap.configPath}</code>
                  {!snap.exists && "（添加首个变量时创建）"}
                </p>
                {snap.conflicts.length > 0 && (
                  <details className="env-conflicts">
                    <summary>有 {snap.conflicts.length} 个变量与系统同名且值不同</summary>
                    <p>终端使用哪个值取决于 Shell 是否已接入 mise。</p>
                    {snap.conflicts.map((c) => (
                      <div key={c.key}>
                        <code>{c.key}</code> · mise <code>{c.miseValue}</code> · 系统{" "}
                        <code>{c.systemValue}</code>
                        {uniqueRows.get(c.key) && (
                          <Button
                            type="button"
                            variant="link"
                            size="sm"
                            disabled={blocked || !!editing}
                            aria-label={`定位全局变量 ${c.key}`}
                            onClick={(event) => locate(c.key, event.currentTarget)}
                          >
                            定位全局条目
                          </Button>
                        )}
                      </div>
                    ))}
                  </details>
                )}
                <form
                  className="env-form"
                  onSubmit={(e) => {
                    e.preventDefault();
                    void handleAdd();
                  }}
                >
                  <Input
                    aria-label="变量名"
                    aria-invalid={duplicate || undefined}
                    placeholder="变量名（如 HTTP_PROXY）"
                    value={newKey}
                    disabled={busy}
                    onChange={(e) => setNewKey(e.target.value)}
                  />
                  <Input
                    aria-label="变量值"
                    placeholder="值"
                    autoComplete="off"
                    spellCheck={false}
                    value={newValue}
                    disabled={busy}
                    onChange={(e) => setNewValue(e.target.value)}
                  />
                  <Button
                    type="submit"
                    disabled={blocked || !newKey.trim() || !!editing || duplicate}
                  >
                    <Plus size={14} aria-hidden="true" />
                    添加
                  </Button>
                </form>
                {duplicate && (
                  <p role="status" className="env-duplicate">
                    变量名已存在，请在下方编辑。高级值需直接修改配置文件。
                  </p>
                )}
                {snap.entries.length === 0 && (
                  <StateBlock size="sm">
                    暂无全局变量。添加后，已接入 mise 的终端与项目会继承这些变量。
                  </StateBlock>
                )}
                <dl className="env-rows sheet-rows">
                  {snap.entries.map((e) => (
                    <div key={e.key}>
                      <dt>
                        <code
                          tabIndex={-1}
                          ref={(node) => {
                            if (node) keyNodes.current.set(e.key, node);
                            else keyNodes.current.delete(e.key);
                          }}
                        >
                          {e.key}
                        </code>
                        {e.kind === "complex" && <span className="pill muted">高级值</span>}
                      </dt>
                      <dd>
                        {editing === e.key ? (
                          <Input
                            aria-label={`修改 ${e.key}`}
                            value={editValue}
                            autoFocus
                            autoComplete="off"
                            spellCheck={false}
                            disabled={busy}
                            onChange={(ev) => setEditValue(ev.target.value)}
                            onKeyDown={(ev) => {
                              if (ev.nativeEvent.isComposing) return;
                              if (ev.key === "Enter") void handleSet(e.key, editValue);
                              if (ev.key === "Escape") setEditing(null);
                            }}
                          />
                        ) : (
                          <code>{e.value || "（空值）"}</code>
                        )}
                        {e.kind === "simple" && (
                          <span className="env-actions">
                            {editing === e.key ? (
                              <>
                                <Button
                                  size="sm"
                                  disabled={blocked || e.value === editValue}
                                  onClick={() => handleSet(e.key, editValue)}
                                >
                                  保存
                                </Button>
                                <Button
                                  variant="secondary"
                                  size="sm"
                                  disabled={busy}
                                  onClick={() => setEditing(null)}
                                >
                                  取消
                                </Button>
                              </>
                            ) : (
                              <>
                                <Button
                                  variant="secondary"
                                  size="sm"
                                  disabled={blocked || !!editing}
                                  onClick={() => {
                                    setEditing(e.key);
                                    setEditingRevision(snap.revision);
                                    setEditValue(e.value);
                                  }}
                                >
                                  编辑
                                </Button>
                                <Button
                                  variant="danger"
                                  size="sm"
                                  disabled={blocked || !!editing}
                                  onClick={() => handleRemove(e.key)}
                                >
                                  删除
                                </Button>
                              </>
                            )}
                          </span>
                        )}
                      </dd>
                    </div>
                  ))}
                </dl>
              </div>
            </section>
          ) : (
            <section className="sheet env-panel" id="env-process-panel" aria-label="应用进程变量">
              <div className="sheet-head">
                <h2>应用进程变量</h2>
                <div className="sheet-actions">
                  <SearchBinding
                    scope="env"
                    label="搜索进程变量"
                    placeholder="搜索变量名或值…"
                    value={sysFilter}
                    change={(value) => {
                      setSysFilter(value);
                      setLimit(SYSTEM_ENV_RENDER_LIMIT);
                    }}
                    standaloneClass="env-search"
                  />
                </div>
              </div>
              <div className="sheet-body">
                <dl className="env-rows sheet-rows">
                  {sysFiltered.slice(0, limit).map((v) => (
                    <div key={v.key}>
                      <dt>
                        <code>{v.key}</code>
                      </dt>
                      <dd>
                        <code>{v.value || "（空值）"}</code>
                      </dd>
                    </div>
                  ))}
                </dl>
                {sysFiltered.length > limit && (
                  <Button
                    variant="secondary"
                    size="sm"
                    onClick={() => setLimit(limit + SYSTEM_ENV_RENDER_LIMIT)}
                  >
                    显示更多（剩余 {sysFiltered.length - limit} 项）
                  </Button>
                )}
                {sysFiltered.length === 0 && (
                  <StateBlock size="sm">没有匹配的系统变量。</StateBlock>
                )}
              </div>
            </section>
          )}
        </>
      )}
    </>
  );
}
