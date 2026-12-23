import { invoke } from "@tauri-apps/api/core";
import { useLayoutEffect, useRef, useState } from "react";
import { Button } from "./ui/button";

const targets = [
  ["macos", "darwin-aarch64"],
  ["windows", "windows-x86_64"],
  ["linux", "linux-x86_64"],
] as const;
const labels = {
  missing: "缺少条目",
  incomplete: "字段缺失或格式不符",
  present: "必要字段形式齐全",
} as const;

type Rows = { key: string; state: keyof typeof labels }[];
function decode(data: unknown): Rows | undefined {
  if (
    !data ||
    typeof data !== "object" ||
    !("kind" in data) ||
    data.kind !== "targets" ||
    Object.keys(data).length !== 4
  )
    return;
  const value = data as Record<string, unknown>;
  const rows: Rows = [];
  for (const [field, key] of targets) {
    const state = value[field];
    if (state !== "missing" && state !== "incomplete" && state !== "present") return;
    rows.push({ key, state });
  }
  return rows;
}

export default function UpdaterManifestReview() {
  const [epoch, setEpoch] = useState(() => ({}));
  const visit = useRef(epoch);
  const mounted = useRef(false);
  const pending = useRef<string | undefined>(undefined);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<Rows | "unavailable">();
  useLayoutEffect(() => {
    mounted.current = true;
    const retire = () => {
      const id = pending.current;
      pending.current = undefined;
      if (id)
        void invoke("updater_manifest_review", { intent: { kind: "cancel", id } }).catch(() => {});
    };
    const onHidden = () => {
      if (!document.hidden) return;
      retire();
      const next = {};
      visit.current = next;
      setEpoch(next);
      setResult(undefined);
      setBusy(false);
    };
    document.addEventListener("visibilitychange", onHidden);
    return () => {
      mounted.current = false;
      retire();
      document.removeEventListener("visibilitychange", onHidden);
    };
  }, []);
  async function pick() {
    if (!mounted.current || visit.current !== epoch || pending.current || document.hidden) return;
    const id = crypto.randomUUID();
    pending.current = id;
    setResult(undefined);
    setBusy(true);
    const owns = () =>
      mounted.current && visit.current === epoch && pending.current === id && !document.hidden;
    try {
      const value = await invoke<unknown>("updater_manifest_review", {
        intent: { kind: "pick", id },
      });
      if (owns() && value !== null) setResult(decode(value) ?? "unavailable");
    } catch {
      if (owns()) setResult("unavailable");
    } finally {
      if (owns()) {
        pending.current = undefined;
        setBusy(false);
      }
    }
  }
  return (
    <section className="preferences-about" aria-label="离线更新清单结构核对">
      <Button size="sm" variant="outline" disabled={busy} onClick={() => void pick()}>
        {busy ? "正在核对清单…" : "选择本地更新清单"}
      </Button>
      <p>
        仅核对文档列出的三个基本更新目标和稳定版本清单结构，不核对其他架构或安装器变体。未验证签名、下载或安装。
      </p>
      {result === "unavailable" ? (
        <p role="status">无法读取清单或其结构不符合核对范围。</p>
      ) : (
        result && (
          <ul aria-label="三个基本更新目标">
            {result.map(({ key, state }) => (
              <li key={key}>
                {key}：{labels[state]}
              </li>
            ))}
          </ul>
        )
      )}
    </section>
  );
}
