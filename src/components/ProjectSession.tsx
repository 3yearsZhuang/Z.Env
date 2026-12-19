import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { GitBranch } from "lucide-react";
import {
  changedHead,
  launchNames,
  readGitBaseline,
  type Baseline,
  type GitSnapshot,
  type LaunchReceipt,
} from "../api/projectLaunch";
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
type Session = { registeredAt: number; first: Request; latest: Request; revision: number };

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
        entry
          ? { ...entry, latest: item, revision: entry.revision + 1 }
          : { registeredAt: now, first: item, latest: item, revision: 0 },
      );
    });
  }
  function forget(path: string, entry: Session) {
    setSessions((previous) => {
      if (previous.get(path) !== entry) return previous;
      const copy = new Map(previous);
      copy.delete(path);
      return copy;
    });
  }
  const others = enabled
    ? [...sessions]
        .filter(([path]) => path !== directory)
        .sort((a, b) => b[1].latest.sentAt - a[1].latest.sentAt)
    : [];
  return { session, record, others, forget, end: () => session && forget(directory, session) };
}
export type SessionControls = ReturnType<typeof useProjectSessions>;

export function SessionSwitcher({
  controls: { others, forget },
  busy,
  onSwitch,
}: {
  controls: SessionControls;
  busy: boolean;
  onSwitch: (path: string) => void;
}) {
  if (!others.length) return null;
  return (
    <details className="session-switcher">
      <summary>切换开发会话（{others.length}）</summary>
      <PanelDescription>
        切换会重新读取项目配置。结束只移除本窗口的记录，不关闭外部应用。
      </PanelDescription>
      <ul>
        {others.map(([path, entry]) => (
          <li key={path}>
            <div>
              <code dir="ltr">{path}</code>
              <p>
                {launchNames[entry.latest.target]} · <SessionTime at={entry.latest.sentAt} />
              </p>
            </div>
            <div className="session-actions">
              <Button
                variant="outline"
                size="sm"
                disabled={busy}
                aria-label={`切换项目 ${path}`}
                onClick={() => onSwitch(path)}
              >
                切换项目
              </Button>
              <Button
                variant="ghost"
                size="sm"
                disabled={busy}
                aria-label={`结束会话 ${path}`}
                onClick={() => forget(path, entry)}
              >
                结束会话
              </Button>
            </div>
          </li>
        ))}
      </ul>
    </details>
  );
}

export function GitHead({
  baseline,
  captured = false,
  peers = [],
}: {
  baseline: Baseline;
  captured?: boolean;
  peers?: (Baseline | undefined)[];
}) {
  if (baseline.kind !== "commit")
    return baseline.kind === "absent"
      ? captured
        ? "打开时未发现 .git"
        : "当前目录未发现 .git"
      : captured
        ? "打开时未取得 Git 基线"
        : "无法读取当前目录的 Git 基线";
  const short = baseline.oid.slice(0, 8);
  const ambiguous = peers.some(
    (peer) => peer?.kind === "commit" && peer.oid !== baseline.oid && peer.oid.startsWith(short),
  );
  return (
    <>
      <bdi>{baseline.branch ?? "分离的 HEAD"}</bdi>
      <code title={baseline.oid}>{ambiguous ? baseline.oid : short}</code>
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

function SessionTime({ at }: { at: number }) {
  const date = new Date(at);
  return <time dateTime={date.toISOString()}>{date.toLocaleString()}</time>;
}

function RequestLine({ request, peers }: { request: Request; peers: Baseline[] }) {
  return (
    <dd>
      <strong>{launchNames[request.target]}</strong>
      <SessionTime at={request.sentAt} />
      <span className="session-baseline">
        <GitBranch size={14} aria-hidden />
        <GitHead baseline={request.baseline} peers={peers} captured />
      </span>
    </dd>
  );
}

function comparison(label: string, previous: Baseline, current: Baseline) {
  const change = changedHead(previous, current);
  if (change === undefined) return `无法与${label}的 Git 基线比较。`;
  return change ? `与${label}相比，${change}已变化。` : `HEAD 与${label}一致。`;
}

export default function ProjectSession({
  directory,
  session,
  onEnd,
  busy,
}: {
  directory: string;
  session: Session;
  onEnd: () => void;
  busy: boolean;
}) {
  const { first, latest, registeredAt } = session;
  const [review, setReview] = useState<GitSnapshot | "reading" | "failed">();
  type Disposition = { sample: GitSnapshot; result: "passed" | "failed" | "notRun" };
  const [selfReport, setSelfReport] = useState<Disposition>();
  const reportCurrent = useRef<Disposition | undefined>(undefined);
  const copying = useRef<Disposition | undefined>(undefined);
  const [copyMessage, setCopyMessage] = useState("");
  const busyNow = useRef(busy);
  useLayoutEffect(() => {
    busyNow.current = busy;
  }, [busy]);
  const scope = useRef<object | undefined>(undefined);
  const observed = useRef<GitSnapshot | undefined>(undefined);
  useLayoutEffect(() => {
    scope.current = {};
    return () => {
      scope.current = undefined;
      observed.current = undefined;
      reportCurrent.current = undefined;
    };
  }, [directory, session]);
  const checking = useRef(false);
  function reportTests(sample: GitSnapshot, result: Disposition["result"]) {
    if (
      !scope.current ||
      busyNow.current ||
      observed.current !== sample ||
      sample.baseline.kind !== "commit"
    )
      return;
    const next = { sample, result };
    reportCurrent.current = next;
    setSelfReport(next);
    setCopyMessage("");
  }
  async function copyHandoff(item: Disposition) {
    const owner = scope.current;
    const current = () =>
      !!owner &&
      scope.current === owner &&
      !busyNow.current &&
      observed.current === item.sample &&
      reportCurrent.current === item;
    if (!current() || copying.current === item) return;
    copying.current = item;
    const outcome = { passed: "通过", failed: "未通过", notRun: "未运行" }[item.result];
    const text = [
      "### 本地测试交付摘要（用户自报，未验证）",
      "- 测试状态：" + outcome,
      "- Git 基线观察时间（UTC）：" + new Date(item.sample.observedAt).toISOString(),
      "- 未验证测试覆盖该提交、未提交改动或当前工作区。",
    ].join("\n");
    try {
      await navigator.clipboard.writeText(text);
      if (current()) setCopyMessage("已复制测试交付摘要。");
    } catch {
      if (current()) setCopyMessage("无法复制测试交付摘要。");
    } finally {
      if (copying.current === item) copying.current = undefined;
    }
  }
  const peers = [first.baseline, latest.baseline];
  if (typeof review === "object") peers.push(review.baseline);
  async function checkHead() {
    const owner = scope.current;
    if (!owner || busy || checking.current) return;
    checking.current = true;
    observed.current = undefined;
    reportCurrent.current = undefined;
    setCopyMessage("");
    setSelfReport(undefined);
    setReview("reading");
    try {
      const sample = await readGitBaseline(directory);
      if (scope.current !== owner) return;
      observed.current = sample;
      setReview(sample);
    } catch {
      if (scope.current === owner) setReview("failed");
    } finally {
      checking.current = false;
    }
  }
  return (
    <Panel variant="soft" spacing="none" className="project-session" aria-label="开发会话">
      <header>
        <h2>开发会话</h2>
        <span>
          登记于 <SessionTime at={registeredAt} />
        </span>
        <div className="session-actions">
          <Button
            variant="outline"
            size="sm"
            onClick={checkHead}
            disabled={busy || review === "reading"}
          >
            <GitBranch size={14} aria-hidden />
            {review === "reading" ? "核对中…" : "核对 Git 基线"}
          </Button>
          <Button variant="ghost" size="sm" disabled={busy} onClick={onEnd}>
            结束会话
          </Button>
        </div>
      </header>
      <code dir="ltr">{directory}</code>
      <dl>
        {first !== latest && (
          <>
            <dt>首次请求</dt>
            <RequestLine request={first} peers={peers} />
          </>
        )}
        <dt>最近请求</dt>
        <RequestLine request={latest} peers={peers} />
      </dl>
      {review === "failed" && <p role="alert">未能核对 Git 基线，请确认项目目录后重试。</p>}
      {typeof review === "object" && (
        <div className="session-review" role="status">
          <div className="session-baseline">
            <strong>核对时</strong>
            <SessionTime at={review.observedAt} />
            <GitHead baseline={review.baseline} peers={peers} />
          </div>
          <p>
            {first !== latest && comparison("首次请求", first.baseline, review.baseline)}
            {comparison("最近请求", latest.baseline, review.baseline)}
          </p>
          <PanelDescription>仅核对读取时的 HEAD，未检查未提交的改动。</PanelDescription>
        </div>
      )}
      {typeof review === "object" && review.baseline.kind === "commit" && (
        <section aria-label="本窗口测试交付记录">
          <p>手动记录与上面这次 Git 观察一起显示，不确认测试覆盖此提交或工作区。</p>
          <div className="session-actions">
            {(
              [
                ["passed", "自报通过"],
                ["failed", "自报未通过"],
                ["notRun", "自报未运行"],
              ] as const
            ).map(([value, label]) => (
              <Button
                key={value}
                size="sm"
                variant="outline"
                disabled={busy}
                aria-pressed={selfReport?.result === value}
                onClick={() => reportTests(review, value)}
              >
                {label}
              </Button>
            ))}
          </div>
          {selfReport?.sample === review && (
            <>
              <p>用户自报，未验证。重新核对 Git 基线或离开本会话视图会清除。</p>
              <Button
                size="sm"
                variant="outline"
                disabled={busy}
                onClick={() => void copyHandoff(selfReport)}
              >
                复制脱敏测试摘要
              </Button>
              {copyMessage && <p role="status">{copyMessage}</p>}
            </>
          )}
        </section>
      )}
      <PanelDescription>
        仅记录系统已接收的请求，未核验进程状态，未登记服务资源。结束只清除此项目的会话，不关闭外部应用。
      </PanelDescription>
    </Panel>
  );
}
