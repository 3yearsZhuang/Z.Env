import { useLayoutEffect, useRef, useState } from "react";
import { Button } from "./ui/button";

type Draft = { aPort: string; bPort: string; aVolume: string; bVolume: string; shared: boolean };
type Review = { port: "unknown" | "same" | "different"; volume: "unknown" | "same" | "different" };

function validPort(port: string) {
  return /^[1-9][0-9]{0,4}(?![\s\S])/u.test(port) && Number(port) <= 65_535;
}
function validVolume(volume: string) {
  // Lowercase ASCII only: do not guess a provider's case or namespace rules.
  return /^[a-z0-9][a-z0-9_.-]{0,62}(?![\s\S])/u.test(volume);
}
function compare(draft: Draft): Review {
  return {
    port:
      !validPort(draft.aPort) || !validPort(draft.bPort)
        ? "unknown"
        : draft.aPort === draft.bPort
          ? "same"
          : "different",
    volume:
      !draft.shared || !validVolume(draft.aVolume) || !validVolume(draft.bVolume)
        ? "unknown"
        : draft.aVolume === draft.bVolume
          ? "same"
          : "different",
  };
}

export default function ProjectResourcePlanner() {
  const [draft, setDraft] = useState<Draft>({
    aPort: "",
    bPort: "",
    aVolume: "",
    bVolume: "",
    shared: false,
  });
  const [result, setResult] = useState<Review>();
  const [open, setOpen] = useState(false);
  const current = useRef(draft);
  const resultCurrent = useRef<Review | undefined>(undefined);
  const active = useRef(false);
  const showing = useRef(false);
  const [visit, setVisit] = useState(() => ({}));
  const liveVisit = useRef(visit);
  const bPort = useRef<HTMLInputElement>(null);
  const bVolume = useRef<HTMLInputElement>(null);
  useLayoutEffect(() => {
    active.current = true;
    return () => {
      active.current = false;
      resultCurrent.current = undefined;
    };
  }, []);
  function edit<K extends keyof Draft>(field: K, value: Draft[K]) {
    if (
      !active.current ||
      liveVisit.current !== visit ||
      !showing.current ||
      current.current !== draft
    )
      return;
    const next = { ...draft, [field]: value };
    current.current = next;
    resultCurrent.current = undefined;
    setDraft(next);
    setResult(undefined);
  }
  function review() {
    if (
      !active.current ||
      liveVisit.current !== visit ||
      !showing.current ||
      current.current !== draft
    )
      return;
    const next = compare(draft);
    resultCurrent.current = next;
    setResult(next);
  }
  function adjust(item: Review, type: "port" | "volume") {
    if (
      !active.current ||
      liveVisit.current !== visit ||
      !showing.current ||
      resultCurrent.current !== item
    )
      return;
    const input = type === "port" ? bPort.current : bVolume.current;
    input?.focus();
    input?.select();
  }

  return (
    <section className="project-resource-planner" aria-label="双任务资源草案">
      <Button
        size="sm"
        variant="outline"
        aria-expanded={open}
        onClick={() => {
          if (!active.current || liveVisit.current !== visit || showing.current !== open) return;
          const next = {};
          liveVisit.current = next;
          setVisit(next);
          showing.current = !open;
          setOpen(!open);
          if (open) {
            resultCurrent.current = undefined;
            setResult(undefined);
          }
        }}
      >
        {open ? "收起双任务资源草案" : "核对双任务资源草案"}
      </Button>
      {open && (
        <>
          <p>只比较你填入的声明，不探测端口占用、可写卷、运行状态或隔离。</p>
          <div className="project-resource-inputs">
            {(["a", "b"] as const).map((side) => (
              <fieldset key={side}>
                <legend>任务 {side.toUpperCase()}</legend>
                <label>
                  127.0.0.1 TCP 端口
                  <input
                    ref={side === "b" ? bPort : undefined}
                    aria-label={`任务 ${side.toUpperCase()} 回环 TCP 端口`}
                    type="text"
                    inputMode="numeric"
                    autoComplete="off"
                    maxLength={5}
                    value={draft[`${side}Port`]}
                    onChange={(e) => edit(`${side}Port`, e.currentTarget.value)}
                  />
                </label>
                <label>
                  可写卷名称（可选）
                  <input
                    ref={side === "b" ? bVolume : undefined}
                    aria-label={`任务 ${side.toUpperCase()} 可写卷名称`}
                    type="text"
                    autoComplete="off"
                    maxLength={63}
                    value={draft[`${side}Volume`]}
                    onChange={(e) => edit(`${side}Volume`, e.currentTarget.value)}
                  />
                </label>
              </fieldset>
            ))}
          </div>
          <label>
            <input
              type="checkbox"
              checked={draft.shared}
              onChange={(e) => edit("shared", e.currentTarget.checked)}
            />{" "}
            两份可写卷声明使用同一命名空间
          </label>
          <div>
            <Button size="sm" variant="outline" onClick={review}>
              核对当前两份声明
            </Button>
          </div>
          {result && (
            <div className="project-resource-result">
              <ul aria-label="资源声明核对结果" aria-live="polite">
                <li>
                  回环 TCP：
                  {result.port === "same"
                    ? "两份声明使用相同端口"
                    : result.port === "different"
                      ? "这两份声明的端口不同"
                      : "无法比较；请各填一个 1–65535 的整数端口"}
                </li>
                <li>
                  可写卷：
                  {result.volume === "same"
                    ? "同一声明命名空间中卷名相同"
                    : result.volume === "different"
                      ? "同一声明命名空间中卷名不同"
                      : "无法比较；需两个受支持名称并确认同一命名空间"}
                </li>
              </ul>
              {result.port === "same" && (
                <Button size="sm" variant="outline" onClick={() => adjust(result, "port")}>
                  修改任务 B 的端口
                </Button>
              )}
              {result.volume === "same" && (
                <Button size="sm" variant="outline" onClick={() => adjust(result, "volume")}>
                  修改任务 B 的卷名
                </Button>
              )}
            </div>
          )}
        </>
      )}
    </section>
  );
}
