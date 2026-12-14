import { useEffect, useState } from "react";
import { GitBranch } from "lucide-react";
import { launchNames, type Baseline, type LaunchReceipt } from "../api/projectLaunch";
import { Button } from "./ui/button";
import { Panel, PanelDescription } from "./ui/panel";
import "./ProjectSession.css";

export interface AcceptedLaunch {
  receipt: LaunchReceipt;
  baseline: Baseline;
  submittedAt: number;
  expiresAt: number;
}

type Request = Pick<LaunchReceipt, "target" | "sentAt"> & { baseline: Baseline };
type Session = { registeredAt: number; first: Request; latest: Request };

function current({ receipt, submittedAt, expiresAt }: AcceptedLaunch, now: number) {
  return submittedAt <= receipt.sentAt && receipt.sentAt <= now && now < expiresAt;
}

// 只由当前项目页持有。只提取可见的回执字段，不保留 planId、授权或粘贴内容。
export function useProjectSessions(directory: string, enabled: boolean) {
  const [sessions, setSessions] = useState(() => new Map<string, Session>());
  useEffect(() => {
    if (!enabled) setSessions((previous) => (previous.size ? new Map() : previous));
  }, [enabled]);
  const session = enabled && directory ? sessions.get(directory) : undefined;
  function record(request: AcceptedLaunch, action: "register" | "update") {
    const { receipt, baseline } = request;
    const key = receipt.projectDirectory;
    const now = Date.now();
    if (!enabled || !directory || key !== directory || !current(request, now)) return;
    const item: Request = {
      target: receipt.target,
      sentAt: receipt.sentAt,
      baseline:
        baseline.kind === "commit"
          ? { kind: "commit", branch: baseline.branch, oid: baseline.oid }
          : { kind: baseline.kind },
    };
    setSessions((previous) => {
      const entry = previous.get(key);
      if (action === "register" && entry) return previous;
      if (action === "update" && !entry) return previous;
      if (entry && entry.latest.sentAt > item.sentAt) return previous;
      return new Map(previous).set(
        key,
        entry ? { ...entry, latest: item } : { registeredAt: now, first: item, latest: item },
      );
    });
  }
  function end() {
    setSessions((previous) => {
      if (!session || previous.get(directory) !== session) return previous;
      const copy = new Map(previous);
      copy.delete(directory);
      return copy;
    });
  }
  return { session, record, end };
}
export type SessionControls = ReturnType<typeof useProjectSessions>;

export function GitHead({
  baseline,
  captured = false,
}: {
  baseline: Baseline;
  captured?: boolean;
}) {
  if (baseline.kind !== "commit")
    return baseline.kind === "absent"
      ? captured
        ? "打开时未发现 .git"
        : "当前目录未发现 .git"
      : captured
        ? "打开时未取得 Git 基线"
        : "无法读取当前目录的 Git 基线";
  return (
    <>
      <bdi>{baseline.branch ?? "分离的 HEAD"}</bdi>
      <code title={baseline.oid}>{baseline.oid.slice(0, 8)}</code>
    </>
  );
}

export function SessionRegistration({
  request,
  controls,
}: {
  request: AcceptedLaunch;
  controls: SessionControls;
}) {
  const { session, record } = controls;
  const [expired, setExpired] = useState(() => !current(request, Date.now()));
  useEffect(() => {
    if (session || expired) return;
    const timer = window.setTimeout(
      () => setExpired(true),
      Math.max(0, request.expiresAt - Date.now()),
    );
    return () => window.clearTimeout(timer);
  }, [request, session, expired]);
  if (
    !expired &&
    session &&
    session.latest.sentAt === request.receipt.sentAt &&
    session.latest.target === request.receipt.target
  ) {
    return <p role="status">本次请求已记入开发会话，关闭后可在项目页查看。</p>;
  }
  if (expired || session) return <p>本次请求不在登记时限内，未记入会话。</p>;
  return (
    <div className="session-registration">
      <Button
        size="sm"
        variant="outline"
        onClick={() => {
          if (!current(request, Date.now())) return setExpired(true);
          record(request, "register");
        }}
      >
        登记开发会话
      </Button>
      <p>仅在本窗口记住目标、时间和 Git 基线。此项目后续的有效回执会更新摘要。</p>
    </div>
  );
}

function RequestLine({ request }: { request: Request }) {
  return (
    <dd>
      <strong>{launchNames[request.target]}</strong>
      <time dateTime={new Date(request.sentAt).toISOString()}>
        {new Date(request.sentAt).toLocaleString()}
      </time>
      <span className="session-baseline">
        <GitBranch size={14} aria-hidden />
        <GitHead baseline={request.baseline} captured />
      </span>
    </dd>
  );
}

export default function ProjectSession({
  directory,
  session,
  onEnd,
}: {
  directory: string;
  session: Session;
  onEnd: () => void;
}) {
  const { first, latest, registeredAt } = session;
  return (
    <Panel variant="soft" spacing="none" className="project-session" aria-label="开发会话">
      <header>
        <h2>开发会话</h2>
        <span>
          登记于{" "}
          <time dateTime={new Date(registeredAt).toISOString()}>
            {new Date(registeredAt).toLocaleString()}
          </time>
        </span>
        <Button variant="outline" size="sm" onClick={onEnd}>
          结束会话
        </Button>
      </header>
      <code dir="ltr">{directory}</code>
      <dl>
        {first !== latest && (
          <>
            <dt>首次请求</dt>
            <RequestLine request={first} />
          </>
        )}
        <dt>最近请求</dt>
        <RequestLine request={latest} />
      </dl>
      <PanelDescription>
        仅记录系统已接收的请求，未核验进程状态，未登记服务资源。结束只清除此项目的会话，不关闭外部应用。
      </PanelDescription>
    </Panel>
  );
}
