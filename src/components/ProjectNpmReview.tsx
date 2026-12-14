import { useEffect, useRef, useState } from "react";
import { AlertTriangle, CheckCircle2, LoaderCircle } from "lucide-react";
import { operationCancel } from "../api";
import { installNpm, npmPreview, type NpmPreview } from "../api/projectNpm";
import { Button } from "./ui/button";
import { DialogClose, DialogDescription, DialogTitle } from "./ui/dialog";

interface Props {
  directory: string;
  dirty: boolean;
  running: boolean;
  setRunning: (running: boolean) => void;
  back?: (result?: string) => void;
}

function reviewNote(data: NpmPreview) {
  switch (data.decision.kind) {
    case "matched":
      return "直接依赖版本一致，保留现有目录。未验证间接依赖或运行结果。";
    case "preserve":
      return "已有 node_modules。部分版本不符或无法读取，已保留原目录。";
    case "empty":
      return "清单中没有需要安装的直接依赖。";
    case "blocked":
      return data.decision.reason;
    case "install":
      return "当前项目还没有 node_modules。安装前会再次核对文件与工具。";
  }
}
const message = (e: unknown) => (e instanceof Error ? e.message : String(e));

export default function ProjectNpmReview({ directory, dirty, running, setRunning, back }: Props) {
  const [data, setData] = useState<NpmPreview>();
  const [error, setError] = useState("");
  const [retry, setRetry] = useState(0);
  const [completed, setCompleted] = useState(false);
  const [cancelling, setCancelling] = useState(false);
  const [cancelError, setCancelError] = useState("");
  const pending = useRef<string | undefined>(undefined);
  const title = useRef<HTMLHeadingElement>(null);
  const plan = data?.decision.kind === "install" ? data.decision : undefined;
  function reviewResult() {
    if (error || !data) return;
    if (completed) return "本次已安装，直接依赖版本与锁文件一致。未运行安装脚本。";
    if (data.decision.kind === "matched") return "本次核对的直接依赖版本一致，已保留现有目录。";
    if (data.decision.kind === "preserve")
      return "本次核对发现版本不符或无法读取，已保留现有目录。";
  }
  const release = (id: string) =>
    void operationCancel(id).catch(() => {
      /* 过期或已被后端撤销 */
    });

  useEffect(() => {
    let active = true;
    title.current?.focus();
    queueMicrotask(async () => {
      if (!active) return;
      try {
        const result = await npmPreview(directory);
        const id = result.decision.kind === "install" ? result.decision.planId : undefined;
        if (!active) {
          if (id) release(id);
          return;
        }
        pending.current = id;
        setData(result);
      } catch (e) {
        if (active) setError(message(e));
      }
    });
    return () => {
      active = false;
      if (pending.current) release(pending.current);
      pending.current = undefined;
    };
  }, [directory, retry]);

  useEffect(() => {
    if (!plan || running || completed || error) return;
    const timer = window.setTimeout(
      () => setError("安装计划已过期，请重新核对。"),
      Math.max(0, plan.expiresAt - Date.now()),
    );
    return () => window.clearTimeout(timer);
  }, [plan, running, error, completed]);

  function refresh() {
    setData(undefined);
    setCompleted(false);
    setError("");
    setRetry((n) => n + 1);
  }
  async function install() {
    if (dirty || !plan || pending.current !== plan.planId || running || error) return;
    pending.current = undefined;
    setRunning(true);
    try {
      await installNpm(plan);
      setCompleted(true);
    } catch (e) {
      setError(message(e));
    } finally {
      setRunning(false);
      setCancelling(false);
      setCancelError("");
    }
  }
  async function cancel() {
    if (!plan || !running || cancelling) return;
    setCancelling(true);
    setCancelError("");
    try {
      await operationCancel(plan.planId);
    } catch {
      setCancelError("取消请求未送达，请重试或等待结果。");
      setCancelling(false);
    }
  }

  return (
    <>
      <div className="dialog-head">
        <DialogTitle tabIndex={-1} ref={title}>
          核对 npm 依赖
        </DialogTitle>
        <DialogDescription>对照 package.json、package-lock.json 与本机直接依赖。</DialogDescription>
      </div>
      <div className="dialog-body npm-review">
        <code className="preparation-directory">{directory}</code>
        {error ? (
          <p role="alert">{error}</p>
        ) : !data ? (
          <p role="status">正在核对清单和锁文件…</p>
        ) : (
          <>
            {running ? (
              <p className="npm-status" role="status">
                <LoaderCircle size={16} className="state-spinning" aria-hidden />
                {cancelling ? "正在取消，等待进程退出…" : "正在临时目录中安装并核对依赖…"}
              </p>
            ) : completed || data.decision.kind === "matched" ? (
              <p className="npm-status success" role="status">
                <CheckCircle2 size={16} aria-hidden />
                {completed
                  ? "已创建 node_modules，直接依赖版本一致。未运行安装脚本。"
                  : reviewNote(data)}
              </p>
            ) : (
              <p className="npm-status" role="status">
                {reviewNote(data)}
              </p>
            )}
            {running && cancelError && <p role="alert">{cancelError}</p>}
            {dirty && plan && (
              <p className="needs-review">编辑器有未保存的改动，请保存或重新载入后再安装。</p>
            )}
            {plan && !completed && (
              <dl>
                <dt>工具</dt>
                <dd>
                  Node.js {plan.node} · npm {plan.npm}
                  <code>{plan.executable}</code>
                </dd>
                <dt>命令</dt>
                <dd>
                  <code>npm ci --ignore-scripts --no-audit --no-fund</code>
                </dd>
                <dt>下载</dt>
                <dd>
                  从 registry.npmjs.org 下载，将向该站点发送包名和版本。使用临时缓存，不带入个人 npm
                  配置。
                </dd>
                <dt>写入</dt>
                <dd>只新增此项目的 node_modules，目标已存在时停止。</dd>
              </dl>
            )}
            {(data.hooks.length > 0 || data.packagesWithHooks > 0) && (
              <p className="npm-status needs-review">
                <AlertTriangle size={15} aria-hidden />{" "}
                <span>
                  {data.hooks.length > 0 && "项目脚本 " + data.hooks.join("、") + "。"}
                  {data.packagesWithHooks > 0 &&
                    "锁文件标记了 " + data.packagesWithHooks + " 个含安装脚本的包。"}
                  {plan ? "跳过脚本可能影响构建。" : "本次未检查脚本是否执行过。"}
                </span>
              </p>
            )}
            {data.direct.length > 0 && (
              <details open={data.decision.kind === "preserve"}>
                <summary>
                  {data.direct.length} 个直接依赖 · 锁文件共 {data.packageCount} 个包
                </summary>
                <table aria-label="直接依赖版本">
                  <thead>
                    <tr>
                      <th>包名</th>
                      <th>锁定版本</th>
                      <th>本机版本</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.direct.map((d) => (
                      <tr key={d.name}>
                        <td>{d.name}</td>
                        <td>{d.locked}</td>
                        <td
                          className={
                            data.decision.kind === "preserve" && d.installed !== d.locked
                              ? "needs-review"
                              : ""
                          }
                        >
                          {completed
                            ? d.locked
                            : (d.installed ??
                              (data.decision.kind === "preserve" ? "未确认" : "未安装"))}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </details>
            )}
          </>
        )}
      </div>
      <div className="dialog-foot">
        {running ? (
          <Button size="sm" variant="outline" disabled={cancelling} onClick={cancel}>
            取消安装
          </Button>
        ) : (
          <>
            {back ? (
              <Button size="sm" variant="ghost" onClick={() => back(reviewResult())}>
                返回预览
              </Button>
            ) : (
              <DialogClose asChild>
                <Button size="sm" variant="ghost">
                  返回项目
                </Button>
              </DialogClose>
            )}
            <Button size="sm" variant="outline" disabled={!data && !error} onClick={refresh}>
              重新核对
            </Button>
            {plan && !completed && !error && (
              <Button size="sm" onClick={install} disabled={dirty}>
                确认下载并安装
              </Button>
            )}
          </>
        )}
      </div>
    </>
  );
}
