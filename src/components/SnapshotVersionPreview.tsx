import { invoke } from "@tauri-apps/api/core";
import { useLayoutEffect, useRef, useState } from "react";
import { Button } from "./ui/button";

const unknown = "无法核对此备份的受支持声明。";
function pin(value: unknown) {
  if (!value || typeof value !== "object" || !("kind" in value)) return;
  if (Object.keys(value).length === 1) {
    if (value.kind === "unknown") return { kind: "unknown" } as const;
    if (value.kind === "absent") return { kind: "absent" } as const;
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
    return { kind: "exact", version: value.version } as const;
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
    return;
  const node = pin(value.node);
  const python = pin(value.python);
  return node && python ? { node, python } : undefined;
}

type Pins = NonNullable<ReturnType<typeof decode>>;
type Pin = Pins["node"];

function label(pin: Pin) {
  return pin.kind === "exact" ? pin.version : pin.kind === "absent" ? "未声明" : "无法确认";
}

function comparison(source: Pin, target: Pin) {
  if (source.kind === "unknown" || target.kind === "unknown") return "无法确认";
  if (source.kind === "absent" && target.kind === "absent") return "两份均未声明";
  if (source.kind === "absent") return "仅目标备份声明";
  if (target.kind === "absent") return "仅来源备份声明";
  return source.version === target.version ? "声明相同" : "声明不同";
}

export default function SnapshotVersionPreview() {
  const visit = useRef<symbol | undefined>(undefined);
  const current = useRef<string | undefined>(undefined);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<Pins>();
  const source = useRef<Pins | undefined>(undefined);
  const [target, setTarget] = useState<Pins>();
  const [error, setError] = useState("");
  const [targetError, setTargetError] = useState("");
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
      source.current = undefined;
      setResult(undefined);
      setTarget(undefined);
      setError("");
      setTargetError("");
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

  async function pick(side: "source" | "target") {
    const owner = visit.current;
    if (!owner || current.current || liveAction.current !== action || document.hidden) return;
    if (side === "target" && (!result || source.current !== result)) return;
    const next = Symbol();
    liveAction.current = next;
    setAction(next);
    const id = crypto.randomUUID();
    current.current = id;
    setBusy(true);
    setError("");
    setTargetError("");
    const fail = side === "source" ? setError : setTargetError;
    const owns = () => visit.current === owner && current.current === id && !document.hidden;
    try {
      const value = await invoke<unknown>("snapshot_selected_versions", {
        intent: { kind: "pick", id },
      });
      if (owns() && value !== null) {
        const parsed = decode(value);
        if (side === "source") {
          source.current = parsed;
          setResult(parsed);
          setTarget(undefined);
        } else setTarget(parsed);
        if (!parsed) fail(unknown);
      }
    } catch {
      if (owns()) {
        if (side === "source") {
          source.current = undefined;
          setResult(undefined);
        }
        setTarget(undefined);
        fail(unknown);
      }
    } finally {
      if (owns()) {
        current.current = undefined;
        setBusy(false);
      }
    }
  }

  return (
    <section aria-label="离线核对快照版本声明">
      <Button
        type="button"
        size="sm"
        variant="outline"
        disabled={busy}
        onClick={() => void pick("source")}
      >
        {busy ? "正在选择或核对…" : "选择备份并核对版本声明"}
      </Button>
      <p className="setting-desc">
        只核对 v2 备份中的声明，不读取本机配置、不恢复数据，不证明目标设备已安装。
      </p>
      {error && <p role="status">{error}</p>}
      {result && !busy && (
        <>
          <p role="status">
            Node.js：{label(result.node)}；Python：{label(result.python)}
          </p>
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={busy}
            onClick={() => void pick("target")}
          >
            选择目标设备导出的备份
          </Button>
          <p className="setting-desc">
            只比较两份备份中的版本声明，不检测目标设备当前安装或生效的版本。
          </p>
          {targetError && <p role="status">{targetError}</p>}
          {target && (
            <ul aria-label="备份版本声明对照">
              <li>
                Node.js：{comparison(result.node, target.node)}（来源 {label(result.node)}；目标{" "}
                {label(target.node)}）
              </li>
              <li>
                Python：{comparison(result.python, target.python)}（来源 {label(result.python)}
                ；目标 {label(target.python)}）
              </li>
            </ul>
          )}
        </>
      )}
    </section>
  );
}
