import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { Check, Code2, Copy, Folder, GitBranch, SquareTerminal } from "lucide-react";
import {
  changedHead,
  discardLaunch,
  executeLaunch,
  launchNames,
  previewLaunch,
  type Baseline,
  type LaunchPreview,
  type LaunchTarget,
} from "../api/projectLaunch";
import { useModules } from "../lib/modules";
import { Button } from "./ui/button";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogTitle,
  DialogTrigger,
} from "./ui/dialog";
import ProjectTargetRuntime from "./ProjectTargetRuntime";
import {
  GitHead,
  SessionRegistration,
  type AcceptedLaunch,
  type SessionControls,
} from "./ProjectSession";
import "./ProjectLaunch.css";

interface Props {
  directory: string;
  dirty: boolean;
  busy: boolean;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  sessions?: SessionControls;
}
const message = (e: unknown) => (e instanceof Error ? e.message : String(e));
const actionName = (target: LaunchTarget) =>
  target === "terminal" ? "用终端打开" : "用 " + launchNames[target] + " 打开";

function baselineChange(previous?: Baseline, current?: Baseline) {
  if (previous?.kind !== "commit" || !current) return;
  const change = changedHead(previous, current);
  if (change === undefined) return "本次无法与上次的 Git 基线对比。";
  if (change) return `当前${change}与上次打开时不同。`;
}

function Directory({ path }: { path: string }) {
  const [copied, setCopied] = useState<"ok" | "failed">();
  async function copy() {
    try {
      await navigator.clipboard.writeText(path);
      setCopied("ok");
    } catch {
      setCopied("failed");
    }
  }
  if (/[\p{Cc}\p{Bidi_Control}]/u.test(path)) {
    return <p role="alert">目录名包含控制字符，请重新选择目录。</p>;
  }
  return (
    <div className="launch-directory">
      <Folder size={16} aria-hidden />
      <code dir="ltr">{path}</code>
      <Button variant="ghost" size="xs" onClick={copy} aria-label="复制目录">
        {copied === "ok" ? <Check size={14} aria-hidden /> : <Copy size={14} aria-hidden />}
        <span aria-live="polite">{copied === "ok" ? "已复制" : "复制"}</span>
      </Button>
      {copied === "failed" && <span role="alert">无法写入剪贴板，请选中路径手动复制。</span>}
    </div>
  );
}

function LaunchReview({
  directory,
  dirty,
  sending,
  setSending,
  last,
  onSent,
  sessions,
}: Pick<Props, "directory" | "dirty" | "sessions"> & {
  sending: boolean;
  setSending: (value: boolean) => void;
  last?: AcceptedLaunch;
  onSent: (last: AcceptedLaunch) => void;
}) {
  const { catalog, preview, enabled } = useModules();
  const demo = !!preview || catalog?.platform === "browser";
  const manual = !!catalog && catalog.platform !== "macos" && !demo;
  const [data, setData] = useState<LaunchPreview>();
  const [target, setTarget] = useState<LaunchTarget>();
  const [error, setError] = useState("");
  const [sent, setSent] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const pending = useRef<LaunchPreview | undefined>(undefined);
  const submitting = useRef<LaunchPreview | undefined>(undefined);
  // 切走或重开对话框时，旧请求可能已交给系统，但迟到回执不能改变新会话。
  useLayoutEffect(
    () => () => {
      submitting.current = undefined;
    },
    [directory, attempt, demo, manual],
  );

  useEffect(() => {
    if (manual) return;
    let active = true;
    queueMicrotask(async () => {
      if (!active) return;
      try {
        const plan = await previewLaunch(directory, demo);
        if (!active) return discardLaunch(plan);
        pending.current = plan;
        setData(plan);
        setTarget(plan.targets[0]);
      } catch (err) {
        if (active) setError(message(err));
      }
    });
    return () => {
      active = false;
      discardLaunch(pending.current);
      pending.current = undefined;
    };
  }, [attempt, directory, demo, manual]);

  useEffect(() => {
    if (!data?.permit || error || sent || sending) return;
    const timer = window.setTimeout(
      () => {
        if (pending.current === data) setError("打开请求已过期，请重新核对。");
      },
      Math.max(0, data.permit.expiresAt - Date.now()),
    );
    return () => window.clearTimeout(timer);
  }, [data, error, sent, sending]);

  function retry() {
    setSent(false);
    setData(undefined);
    setTarget(undefined);
    setError("");
    setAttempt((i) => i + 1);
  }

  async function submit() {
    if (!target || demo || manual || !data?.permit || error || pending.current !== data) return;
    pending.current = undefined;
    submitting.current = data;
    const submittedAt = Date.now();
    setSending(true);
    try {
      const receipt = await executeLaunch(data, target);
      if (submitting.current !== data) return;
      const request = {
        receipt,
        baseline: data.baseline,
        submittedAt,
        expiresAt: data.permit.expiresAt,
      };
      onSent(request);
      sessions?.record(request, "update");
      setSent(true);
    } catch (err) {
      discardLaunch(data);
      if (submitting.current === data) setError(message(err));
    } finally {
      if (submitting.current === data) {
        submitting.current = undefined;
        setSending(false);
      }
    }
  }

  const changed = baselineChange(last?.baseline, data?.baseline);
  return (
    <>
      <div className="dialog-head">
        <DialogTitle>打开终端或 IDE</DialogTitle>
        <DialogDescription>
          {demo
            ? "浏览器示例仅展示操作流程，无法打开本机应用。"
            : manual
              ? "当前平台可复制目录，在终端或编辑器中手动打开。"
              : "只传递当前目录，不安装依赖或更改环境变量。"}
        </DialogDescription>
      </div>
      <div className="dialog-body">
        <Directory path={directory} />
        {data && !error && (
          <div className="launch-git">
            <GitBranch size={15} aria-hidden />
            <GitHead baseline={data.baseline} peers={[last?.baseline]} />
          </div>
        )}
        {changed && !error && !sent && <p className="launch-warning">{changed}</p>}
        {dirty && (
          <p className="launch-warning">未保存的草稿会保留在这里，外部工具只读取磁盘内容。</p>
        )}
        {error ? (
          <p role="alert">{error}</p>
        ) : sent && last ? (
          <div role="status" className="launch-receipt">
            <strong>系统已接收「{actionName(last.receipt.target)}」请求。</strong>
            <p>请在目标窗口核对工作目录和工具版本。Z.Env 尚未验证实际加载的环境。</p>
          </div>
        ) : manual ? null : !data ? (
          <p role="status">正在核对目录和本机应用…</p>
        ) : !target ? (
          <p role="status">在标准位置未找到可用的终端、VS Code 或 Cursor。可复制目录手动打开。</p>
        ) : (
          <>
            <fieldset disabled={sending}>
              <legend className="sr-only">选择应用</legend>
              {data.targets.map((app) => {
                const Icon = app === "terminal" ? SquareTerminal : Code2;
                return (
                  <label key={app}>
                    <Icon size={17} aria-hidden />
                    {launchNames[app]}
                    <input
                      type="radio"
                      name="project-launch"
                      checked={target === app}
                      onChange={() => setTarget(app)}
                    />
                  </label>
                );
              })}
            </fieldset>
            <p>
              {target === "terminal"
                ? "终端可能运行 Shell 启动脚本和目录钩子。"
                : "编辑器可能加载项目设置、扩展和自动任务。"}
              请只打开信任的项目。
            </p>
          </>
        )}
        {sent &&
          last &&
          !error &&
          !manual &&
          !demo &&
          enabled.development &&
          last.receipt.projectDirectory === directory &&
          last.receipt.target === target && (
            <>
              {sessions && (
                <SessionRegistration key={last.receipt.planId} request={last} controls={sessions} />
              )}
              <ProjectTargetRuntime key={"check-" + last.receipt.planId} receipt={last.receipt} />
            </>
          )}
        {last && !sent && (
          <p className="launch-last">
            上次请求 · {new Date(last.receipt.sentAt).toLocaleTimeString()} ·{" "}
            {launchNames[last.receipt.target]}
            {last.baseline.kind === "commit" && (
              <>
                {" "}
                · <GitHead baseline={last.baseline} peers={[data?.baseline]} />
              </>
            )}
          </p>
        )}
      </div>
      <div className="dialog-foot">
        <DialogClose asChild>
          <Button size="sm" variant="outline" disabled={sending}>
            {sent || manual || demo ? "完成" : "取消"}
          </Button>
        </DialogClose>
        {error || sent || (data && !target) ? (
          <Button size="sm" onClick={retry}>
            {sent ? "打开其他工具" : "重新核对"}
          </Button>
        ) : target ? (
          <Button size="sm" disabled={demo || !data?.permit || sending} onClick={submit}>
            {sending ? "正在发送…" : actionName(target)}
          </Button>
        ) : null}
      </div>
    </>
  );
}

export default function ProjectLaunch({
  directory,
  dirty,
  busy,
  open,
  onOpenChange,
  sessions,
}: Props) {
  const [sending, setSending] = useState(false);
  const [last, setLast] = useState<AcceptedLaunch>();
  useLayoutEffect(() => {
    if (!open) setSending(false);
  }, [open]);
  return (
    <Dialog open={open} onOpenChange={(next) => !sending && onOpenChange(next)}>
      <DialogTrigger asChild>
        <Button disabled={busy}>
          <SquareTerminal size={16} aria-hidden />
          打开终端或 IDE
        </Button>
      </DialogTrigger>
      <DialogContent className="project-launch w-[496px]" showClose={!sending}>
        {open && (
          <LaunchReview
            sessions={sessions}
            directory={directory}
            dirty={dirty}
            sending={sending}
            setSending={setSending}
            last={last}
            onSent={setLast}
          />
        )}
      </DialogContent>
    </Dialog>
  );
}
