import { invoke } from "@tauri-apps/api/core";
import { useLayoutEffect, useRef, useState } from "react";
import { Button } from "./ui/button";

const unknown = "无法核对此备份的受支持声明。";
function pin(value: unknown): string | undefined {
  if (!value || typeof value !== "object" || !("kind" in value)) return;
  if (Object.keys(value).length === 1) {
    if (value.kind === "unknown") return "无法确认";
    if (value.kind === "absent") return "未声明";
  }
  if (
    value.kind === "exact" &&
    Object.keys(value).length === 2 &&
    "version" in value &&
    typeof value.version === "string" &&
    /^(?:0|[1-9][0-9]{0,3})\.(?:0|[1-9][0-9]{0,3})\.(?:0|[1-9][0-9]{0,3})$(?![\s\S])/u.test(
      value.version,
    )
  )
    return value.version;
}

function decode(value: unknown) {
  if (
    !value ||
    typeof value !== "object" ||
    !("kind" in value) ||
    value.kind !== "preview" ||
    Object.keys(value).length !== 3 ||
    !("node" in value) ||
    !("python" in value)
  )
    return unknown;
  const node = pin(value.node);
  const python = pin(value.python);
  return node && python ? `Node.js：${node}；Python：${python}` : unknown;
}

export default function SnapshotVersionPreview() {
  const visit = useRef<symbol | undefined>(undefined);
  const current = useRef<string | undefined>(undefined);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState("");
  const [action, setAction] = useState(() => Symbol());
  const liveAction = useRef(action);

  function cancel() {
    const id = current.current;
    current.current = undefined;
    if (id)
      void invoke("snapshot_selected_versions", { intent: { kind: "cancel", id } }).catch(() => {});
  }
  useLayoutEffect(() => {
    visit.current = Symbol();
    const hidden = () => {
      if (!document.hidden) return;
      cancel();
      setBusy(false);
      setResult("");
      const next = Symbol();
      liveAction.current = next;
      setAction(next);
    };
    document.addEventListener("visibilitychange", hidden);
    return () => {
      visit.current = undefined;
      cancel();
      document.removeEventListener("visibilitychange", hidden);
    };
  }, []);

  async function pick() {
    const owner = visit.current;
    if (!owner || current.current || liveAction.current !== action || document.hidden) return;
    const next = Symbol();
    liveAction.current = next;
    setAction(next);
    const id = crypto.randomUUID();
    current.current = id;
    setBusy(true);
    setResult("");
    const owns = () => visit.current === owner && current.current === id && !document.hidden;
    try {
      const value = await invoke<unknown>("snapshot_selected_versions", {
        intent: { kind: "pick", id },
      });
      if (owns() && value !== null) setResult(decode(value));
    } catch {
      if (owns()) setResult(unknown);
    } finally {
      if (owns()) {
        current.current = undefined;
        setBusy(false);
      }
    }
  }

  return (
    <section aria-label="离线核对快照版本声明">
      <Button type="button" size="sm" variant="outline" disabled={busy} onClick={() => void pick()}>
        {busy ? "正在选择或核对…" : "选择备份并核对版本声明"}
      </Button>
      <p className="setting-desc">
        只核对 v2 备份中的声明，不读取本机配置、不恢复数据，不证明目标设备已安装。
      </p>
      {result && <p role="status">{result}</p>}
    </section>
  );
}
