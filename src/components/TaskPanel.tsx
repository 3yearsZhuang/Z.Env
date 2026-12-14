import { useEffect, useId, useRef, useState } from "react";
import { CircleCheck, CircleX, ListTodo, LoaderCircle, WifiOff, X } from "lucide-react";
import { errorMessage, operationCancel, operationList, type Operation } from "../api";
import "./GlassMaterials.css";
import "./TaskPanel.css";
import { Dialog, DialogClose, DialogContent, DialogTitle, DialogTrigger } from "./ui/dialog";
import { Button } from "./ui/button";

const LABELS = {
  running: "进行中",
  completed: "已完成",
  partial: "部分失败",
  failed: "失败",
  cancelled: "已取消",
  interrupted: "已中断，未重放",
};
const STEP_LABELS = {
  preflight: "前置条件",
  command: "执行变更",
  refresh: "重读来源",
  verify: "确认结果",
  compensate: "补偿本次变更",
};
const STEP_STATUSES = {
  planned: "待执行",
  running: "进行中",
  completed: "已完成",
  failed: "未完成",
  skipped: "已跳过",
};

/** 任务属于应用；切页或重新加载后仍可从后端恢复查看与取消。 */
export default function TaskPanel() {
  const summaryId = useId();
  const [jobs, setJobs] = useState<Operation[] | null>(null);
  const [error, setError] = useState("");
  const [disconnected, setDisconnected] = useState(false);
  const [pendingIds, setPendingIds] = useState<Set<string>>(new Set());
  const pendingRef = useRef(new Set<string>());
  useEffect(() => {
    let stopped = false;
    let polling = false;
    let timer: ReturnType<typeof setTimeout>;
    const poll = async () => {
      if (stopped || polling || document.hidden) return;
      polling = true;
      try {
        const next = await operationList();
        if (!stopped) {
          setJobs(next);
          setDisconnected(false);
          // 取消请求已发出后，等待后端确认终态；慢速轮询不能重新开放取消按钮。
          const pending = pendingRef.current;
          for (const id of pending) {
            if (!next.some((job) => job.id === id && job.status === "running")) pending.delete(id);
          }
          setPendingIds(new Set(pending));
        }
      } catch {
        if (!stopped) setDisconnected(true);
      }
      polling = false;
      if (!stopped && !document.hidden) timer = setTimeout(poll, 1000);
    };
    const resume = () => {
      clearTimeout(timer);
      void poll();
    };
    document.addEventListener("visibilitychange", resume);
    void poll();
    return () => {
      stopped = true;
      document.removeEventListener("visibilitychange", resume);
      clearTimeout(timer);
    };
  }, []);

  async function cancel(job: Operation) {
    if (job.cancelRequested || pendingRef.current.has(job.id)) return;
    pendingRef.current.add(job.id);
    setPendingIds(new Set(pendingRef.current));
    setError("");
    try {
      await operationCancel(job.id);
    } catch (e) {
      pendingRef.current.delete(job.id);
      setPendingIds(new Set(pendingRef.current));
      setError(`无法取消「${job.label}」：${errorMessage(e)}`);
    }
  }

  const active = jobs?.filter((job) => job.status === "running") ?? [];
  const hint = disconnected
    ? "连接中断，正在重试"
    : active.length
      ? `${active.length} 项进行中：${active[0].label}`
      : jobs?.length
        ? `共 ${jobs.length} 项`
        : jobs
          ? "暂无任务"
          : "正在读取任务…";
  return (
    <Dialog>
      <span id={summaryId} className="visually-hidden" aria-live="polite">
        {hint}
      </span>
      <DialogTrigger asChild>
        <Button
          variant="outline"
          size="icon-lg"
          className="task-center-toggle"
          aria-label="最近任务"
          aria-describedby={summaryId}
          title={`最近任务 · ${hint}`}
          data-offline={disconnected}
        >
          {disconnected ? (
            <WifiOff size={20} aria-hidden="true" />
          ) : (
            <ListTodo size={20} aria-hidden="true" />
          )}
          {!disconnected && active.length > 0 && (
            <span className="task-center-badge" aria-hidden="true">
              {active.length > 99 ? "99+" : active.length}
            </span>
          )}
        </Button>
      </DialogTrigger>
      <DialogContent className="task-center" showClose={false} aria-describedby={undefined}>
        <header className="task-center-head">
          <DialogTitle>最近任务</DialogTitle>
          {!!jobs?.length && <span className="task-center-count">{jobs.length}</span>}
          {!disconnected && active.length > 0 && (
            <LoaderCircle size={15} className="task-center-spinner" aria-hidden="true" />
          )}
          <DialogClose asChild>
            <Button variant="ghost" size="icon-sm" aria-label="关闭最近任务">
              <X size={17} aria-hidden="true" />
            </Button>
          </DialogClose>
        </header>
        <div className="task-center-body" tabIndex={0} role="region" aria-label="任务列表">
          {!disconnected && !jobs?.length && <p className="task-center-empty">{hint}</p>}
          {disconnected && (
            <p className="task-center-warning" role="status">
              连接中断，正在重试。{!!jobs?.length && "下方显示上次获取的结果。"}
            </p>
          )}
          {error && (
            <div className="task-center-error" role="alert">
              <span>{error}</span>
              <Button
                variant="outline"
                className="icon-only"
                aria-label="关闭任务错误提示"
                onClick={() => setError("")}
              >
                <X size={14} />
              </Button>
            </div>
          )}
          {jobs?.map((job) => {
            const cancelling = job.cancelRequested || pendingIds.has(job.id);
            return (
              <section key={job.id} className="task-center-entry" aria-label={job.label}>
                <div className="task-center-entry-head">
                  <strong>{job.label}</strong>
                  <span className={`task-center-status ${job.status}`}>
                    {job.status === "completed" && <CircleCheck size={12} aria-hidden="true" />}
                    {(job.status === "failed" ||
                      job.status === "partial" ||
                      job.status === "interrupted") && <CircleX size={12} aria-hidden="true" />}
                    {job.status === "running" && cancelling ? "正在取消" : LABELS[job.status]}
                  </span>
                </div>
                {job.steps && job.steps.length > 0 && (
                  <ol aria-label={`${job.label}的执行步骤`} className="task-center-steps">
                    {job.steps.map((step, index) => (
                      <li key={index}>
                        {STEP_LABELS[step.kind]} · {STEP_STATUSES[step.status]}
                      </li>
                    ))}
                  </ol>
                )}
                {job.compensation && (
                  <p role="status">
                    {job.compensation === "completed"
                      ? "本次补偿已完成，请刷新确认原来源状态。"
                      : job.compensation === "conflict"
                        ? "补偿遇到外部修改，未覆盖冲突内容；请检查绑定记录与配置备份。"
                        : "补偿未完成，请检查绑定记录与配置备份。"}
                  </p>
                )}
                <div className="task-center-actions">
                  <details className="task-center-log">
                    <summary>查看输出 · {job.lines.length} 行</summary>
                    <pre className="terminal" tabIndex={0} aria-label={`${job.label}的任务输出`}>
                      {job.lines.join("\n") ||
                        (job.status === "running" ? "等待输出…" : "没有任务输出")}
                    </pre>
                  </details>
                  {job.status === "running" && (
                    <Button
                      variant="secondary"
                      size="xs"
                      className="task-center-cancel"
                      disabled={cancelling || disconnected}
                      aria-label={`取消任务：${job.label}`}
                      onClick={() => void cancel(job)}
                    >
                      {cancelling ? "正在取消…" : "取消任务"}
                    </Button>
                  )}
                </div>
              </section>
            );
          })}
        </div>
      </DialogContent>
    </Dialog>
  );
}
