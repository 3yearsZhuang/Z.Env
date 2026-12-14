import { useRef, useState } from "react";
import { Blocks, Boxes, Check, Layers, Monitor, Terminal } from "lucide-react";
import { allModules, ids, sameSelection, useModules, type Selection } from "../lib/modules";
import { Button } from "./ui/button";
import { Panel } from "./ui/panel";
import { Switch } from "./ui/switch";
import "./ModuleCenter.css";

const icons = { development: Terminal, ai: Blocks, containers: Boxes, maintenance: Monitor };
const minimal: Selection = { development: false, ai: false, containers: false, maintenance: false };
const presets = [
  { label: "开发与 AI", value: { ...minimal, development: true, ai: true } },
  { label: "仅 AI", value: { ...minimal, ai: true } },
  { label: "仅容器", value: { ...minimal, containers: true } },
  { label: "全部功能", value: allModules },
];
export default function ModuleCenter({ welcome = false }: { welcome?: boolean }) {
  const { catalog, enabled, save, preview } = useModules();
  const [draft, setDraft] = useState(welcome ? presets[0].value : enabled);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const [saved, setSaved] = useState(false);
  const flight = useRef(false);
  if (!catalog || !save) return null;
  const dirty = !sameSelection(draft, enabled);
  function select(next: Selection) {
    setDraft(next);
    setSaved(false);
    setError("");
  }
  async function apply() {
    if (!save || flight.current) return;
    flight.current = true;
    setPending(true);
    setError("");
    setSaved(false);
    try {
      await save(draft);
      setSaved(true);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      flight.current = false;
      setPending(false);
    }
  }
  return (
    <Panel spacing="none" variant="flush" className="module-center" aria-labelledby="module-title">
      <div className="module-intro">
        <header>
          <h2 id="module-title">
            <Layers size={17} aria-hidden="true" />
            功能模块
          </h2>
          <span>
            {ids.filter((id) => draft[id]).length} / {ids.length} 已选
          </span>
        </header>
        <p className="module-policy">
          项目编辑、历史和任务始终可用。停用模块会停止相关检测并撤销待执行的计划，保留配置和已有资源。
        </p>
        <div className="module-presets" role="group" aria-label="模块组合">
          {presets.map((p) => (
            <button
              key={p.label}
              aria-pressed={sameSelection(p.value, draft)}
              disabled={pending}
              onClick={() => select(p.value)}
            >
              {p.label}
            </button>
          ))}
        </div>
      </div>
      {catalog.modules.map((m) => {
        const Icon = icons[m.id];
        return (
          <div key={m.id} className="module-row" data-module={m.id}>
            <Icon size={17} aria-hidden="true" />
            <div>
              <label htmlFor={"module-" + m.id}>{m.name}</label>
              <p id={"summary-" + m.id}>{m.description}</p>
              <details>
                <summary>依赖与权限</summary>
                <p>
                  {m.requirements}。{m.access}。
                </p>
              </details>
            </div>
            <Switch
              id={"module-" + m.id}
              aria-label={m.name}
              aria-describedby={"summary-" + m.id}
              checked={draft[m.id]}
              disabled={pending}
              onCheckedChange={(value) => select({ ...draft, [m.id]: value })}
            />
          </div>
        );
      })}
      {error && <p role="alert">{error}</p>}
      <footer>
        {saved ? (
          <span role="status">
            <Check size={15} />
            已应用{preview ? "到当前预览" : ""}
          </span>
        ) : (
          <span>{preview ? "示例设置仅在当前标签页生效" : "内置模块，无需下载"}</span>
        )}
        {dirty && !welcome && (
          <Button variant="outline" size="sm" onClick={() => select(enabled)} disabled={pending}>
            撤销更改
          </Button>
        )}
        <Button size="sm" disabled={pending || (!dirty && !welcome)} onClick={() => void apply()}>
          {pending ? "应用中…" : welcome ? "进入 Z.Env" : "应用更改"}
        </Button>
      </footer>
    </Panel>
  );
}
