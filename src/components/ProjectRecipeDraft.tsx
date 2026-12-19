import { useLayoutEffect, useMemo, useRef, useState } from "react";
import { presetParseTools } from "../api";
import { Button } from "./ui/button";

const exact = /^(?:0|[1-9][0-9]{0,3})\.(?:0|[1-9][0-9]{0,3})\.(?:0|[1-9][0-9]{0,3})$(?![\s\S])/u;

function literalTools(body: string) {
  if (body.length > 8192 || /\r(?!\n)/u.test(body)) return;
  const lines = body
    .split(/\r?\n/u)
    .map((line) => line.replace(/^[ \t]+|[ \t]+$/gu, ""))
    .filter(Boolean);
  if (lines.shift() !== "[tools]" || lines.length > 2) return;
  const values = new Map<string, string>();
  for (const line of lines) {
    const match = /^(node|python)[ \t]*=[ \t]*(["'])([0-9.]+)\2$/u.exec(line);
    if (!match || !exact.test(match[3]) || values.has(match[1])) return;
    values.set(match[1], match[3]);
  }
  return values;
}

type View = "loading" | "review" | "unsupported" | "unavailable" | "missing";
export default function ProjectRecipeDraft({
  target,
  body,
  current,
}: {
  target: string;
  body: string;
  current: () => boolean;
}) {
  const frame = useMemo(() => ({}), [target, body]);
  const live = useRef<object | undefined>(undefined);
  const request = useRef<object | undefined>(undefined);
  const [result, setResult] = useState<{
    frame: object;
    view: View;
    node?: string;
    python?: string;
  }>();
  useLayoutEffect(() => {
    live.current = frame;
    const hidden = () => {
      if (!document.hidden) return;
      request.current = undefined;
      setResult(undefined);
    };
    document.addEventListener("visibilitychange", hidden);
    return () => {
      live.current = undefined;
      request.current = undefined;
      document.removeEventListener("visibilitychange", hidden);
    };
  }, [frame]);
  async function prepare() {
    if (live.current !== frame || !current() || request.current || document.hidden) return;
    const values = literalTools(body);
    if (!values) {
      setResult({ frame, view: "unsupported" });
      return;
    }
    const node = values.get("node");
    const python = values.get("python");
    const id = {};
    request.current = id;
    setResult({ frame, view: "loading" });
    const owns = () =>
      live.current === frame && request.current === id && current() && !document.hidden;
    try {
      const rows = await presetParseTools(body);
      if (!owns()) return;
      const agrees =
        Array.isArray(rows) &&
        rows.length === values.size &&
        [...values].every(
          ([name, version]) =>
            rows.filter((row) => row?.name === name && row.version === version).length === 1,
        );
      setResult(
        agrees
          ? { frame, view: node && python ? "review" : "missing", node, python }
          : { frame, view: "unavailable" },
      );
    } catch {
      if (owns()) setResult({ frame, view: "unavailable" });
    } finally {
      if (owns()) request.current = undefined;
    }
  }
  const shown = result?.frame === frame ? result : undefined;
  return (
    <section className="project-draft-review" aria-label="项目运行时配方草稿">
      <Button
        size="sm"
        variant="outline"
        disabled={shown?.view === "loading"}
        onClick={() => void prepare()}
      >
        复核项目配方草稿
      </Button>
      {shown && (
        <div role="status">
          {shown.view === "loading" && "正在核对已载入的版本声明…"}
          {shown.view === "unsupported" &&
            "声明有歧义或超出核对范围。请在编辑器核对 [tools] 中单一的 Node.js 与 Python 精确版本。"}
          {shown.view === "unavailable" && "无法确认这份已载入的声明，请检查配置后重试。"}
          {(shown.view === "review" || shown.view === "missing") && (
            <>
              <p>
                Node.js：{shown.node ?? "未声明"}；Python：{shown.python ?? "未声明"}
              </p>
              <p>
                {shown.view === "review"
                  ? "下一步：分别核对 Node.js 和 Python 来源与声明。"
                  : "缺少版本声明，未形成双工具草稿。请先核对配置。"}
              </p>
            </>
          )}
          <p>只看本页已载入的配置版本；不是执行计划，不核对运行时是否安装或生效。</p>
        </div>
      )}
    </section>
  );
}
