import { useEffect, useRef, useState } from "react";
import { MinusCircle, CircleCheck, CircleX, RefreshCw, TriangleAlert } from "lucide-react";
import { doctorRun, doctorFix, errorMessage, type DoctorCheck } from "../api";
import { InstallationReview } from "./InstallationReview";
import { useModules } from "../lib/modules";
import { Button } from "./ui/button";
import { Notice } from "./ui/notice";

const levels = {
  skipped: { label: "未采集", icon: MinusCircle },
  ok: { label: "正常", icon: CircleCheck },
  warn: { label: "注意", icon: TriangleAlert },
  fail: { label: "异常", icon: CircleX },
};

export default function DoctorPanel({
  onFixed,
  active = true,
}: { onFixed?: () => void; active?: boolean } = {}) {
  const {
    enabled: { containers, development },
    preview,
  } = useModules();
  const lastScope = useRef<boolean | null>(null);
  const [report, setReport] = useState<{ containers: boolean; checks: DoctorCheck[] } | null>(null);
  const checks = report?.containers === containers ? report.checks : null;
  const [running, setRunning] = useState(false);
  const [msg, setMsg] = useState("");
  const [error, setError] = useState("");
  const [fixingId, setFixingId] = useState<string | null>(null);

  async function run(afterFix = false) {
    lastScope.current = containers;
    setRunning(true);
    if (!afterFix) setMsg("");
    setError("");
    try {
      setReport({ containers, checks: await doctorRun() });
    } catch (e) {
      // 修复已完成时单独提示复查失败，避免将已写入的结果误报为操作失败。
      setReport(null);
      setError(`${afterFix ? "修复后复查失败" : "体检失败"}：${errorMessage(e)}`);
    } finally {
      setRunning(false);
    }
  }

  useEffect(() => {
    // 旧巡检仍在运行时先等它结束，再按当前模块选择复查；隐藏期间不轮询。
    if (!active) lastScope.current = null;
    else if (!running && !fixingId && lastScope.current !== containers) void run();
  }, [active, containers, running, fixingId]);

  async function handleFix(id: string) {
    setFixingId(id);
    setMsg("");
    setError("");
    try {
      setMsg(await doctorFix(id));
      onFixed?.();
      await run(true);
    } catch (e) {
      setError(`修复失败：${errorMessage(e)}`);
    } finally {
      setFixingId(null);
    }
  }

  const checked = checks?.filter((check) => check.level !== "skipped") ?? [];
  const issues = checked.filter((check) => check.level !== "ok").length;
  const busy = running || fixingId !== null;
  return (
    <section className="doctor-results" aria-label="环境健康">
      <div className="runtime-management-toolbar">
        <span role="status">
          {running
            ? "正在巡检整机环境…"
            : !checks?.length
              ? "暂无检查结果"
              : checks.length > checked.length
                ? `已检查 ${checked.length} 项，${issues} 项需处理，${checks.length - checked.length} 项已跳过`
                : issues
                  ? `${checks.length} 项检查，${issues} 项需处理`
                  : `${checks.length} 项检查全部正常`}
        </span>
        <Button variant="outline" size="sm" onClick={() => void run()} disabled={busy}>
          <RefreshCw
            size={14}
            className={running ? "state-spinning" : undefined}
            aria-hidden="true"
          />
          {running ? "巡检中…" : "重新巡检"}
        </Button>
      </div>
      {error && <Notice tone="error">{error}</Notice>}
      {msg && <Notice tone="success">{msg}</Notice>}
      <ul>
        {checks?.map((check) => {
          const { label, icon: Icon } = levels[check.level];
          return (
            <li className="doctor-result" data-level={check.level} key={check.id}>
              <Icon size={16} aria-hidden="true" />
              <div>
                <strong>
                  {check.title} · {label}
                </strong>
                <p>{check.detail}</p>
                {check.hint && <p>{check.hint}</p>}
              </div>
              {check.fixable && check.level !== "ok" && check.level !== "skipped" && (
                <Button
                  variant="secondary"
                  size="sm"
                  disabled={busy}
                  onClick={() => handleFix(check.id)}
                >
                  {fixingId === check.id ? "修复中…" : "一键修复"}
                </Button>
              )}
            </li>
          );
        })}
      </ul>
      {active && development && !preview && <InstallationReview />}
    </section>
  );
}
