import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { RefreshCw } from "lucide-react";
import { errorMessage } from "../api";
import {
  containerTarget,
  dockerLogs,
  dockerStats,
  type Container,
  type DockerInventory,
  type ResourceSample,
} from "../api/docker";
import { Button } from "./ui/button";
import { ModalSearchHost, SearchBinding } from "./WorkspaceSearch";
import { Dialog, DialogContent, DialogTitle, DialogDescription } from "./ui/dialog";

interface Props {
  data: DockerInventory;
  row: Container;
  logs: boolean;
  receipt?: {
    value: DockerInventory;
    current: () => boolean;
    fresh: () => boolean;
    remaining: () => number;
  };
  close: () => void;
}

type Response = { lines: string[] } | { stats: ResourceSample } | { error: string };

function DetailBody({ data, row, logs }: { data: DockerInventory; row: Container; logs: boolean }) {
  const [query, setQuery] = useState("");
  const [attempt, setAttempt] = useState(0);
  const [result, setResult] = useState<Response | null>(null);
  const canRead = logs || row.state === "running";
  useEffect(() => {
    if (!canRead) return;
    let current = true;
    const target = containerTarget(data, row);
    // 切换标签、刷新或关闭后不保留上一份日志。
    queueMicrotask(async () => {
      if (!current) return;
      try {
        const value = logs
          ? { lines: (await dockerLogs(target)).lines }
          : { stats: await dockerStats(target) };
        if (current) setResult(value);
      } catch (e) {
        if (current) setResult({ error: errorMessage(e) });
      }
    });
    return () => {
      current = false;
    };
  }, [data, row, logs, attempt, canRead]);
  const sample = result && "stats" in result ? result.stats : null;
  const lines = result && "lines" in result ? result.lines : null;
  const visible = lines?.filter((line) => line.toLowerCase().includes(query.trim().toLowerCase()));
  return (
    <div className="docker-body">
      {!logs && (
        <dl className="docker-info">
          <dt>镜像</dt>
          <dd>{row.image}</dd>
          <dt>状态</dt>
          <dd>{row.status || row.state}</dd>
          {row.project && (
            <>
              <dt>Compose</dt>
              <dd>{[row.project, row.service].filter(Boolean).join(" / ")}</dd>
            </>
          )}
          <dt>端口</dt>
          <dd>
            <code>{row.ports || "无"}</code>
          </dd>
          <dt>容器 ID</dt>
          <dd>
            <code>{row.id}</code>
          </dd>
        </dl>
      )}
      {canRead && (
        <div className="docker-read-actions">
          {logs ? (
            <>
              <ModalSearchHost />
              <SearchBinding
                scope="logs"
                label="筛选容器日志"
                placeholder="在这次读取的日志中搜索"
                value={query}
                change={setQuery}
              />
            </>
          ) : (
            <h3>资源用量</h3>
          )}
          <Button
            size="sm"
            variant="outline"
            disabled={!result}
            onClick={() => {
              setResult(null);
              setAttempt((n) => n + 1);
            }}
          >
            <RefreshCw size={14} aria-hidden="true" />
            {result && "error" in result ? "重试" : "刷新"}
          </Button>
        </div>
      )}
      {logs && (
        <p className="docker-hint">
          最近 120 行，时间为 UTC。日志可能包含敏感信息，仅在本次查看时读取。
        </p>
      )}
      {canRead && !result && <p role="status">正在读取{logs ? "日志" : "资源用量"}…</p>}
      {result && "error" in result && <p role="alert">{result.error}</p>}
      {sample && (
        <dl className="docker-info">
          <dt>CPU</dt>
          <dd>{sample.cpu}</dd>
          <dt>内存 / 上限</dt>
          <dd>{sample.memory}</dd>
          <dt>网络接收 / 发送</dt>
          <dd>{sample.network}</dd>
          <dt>磁盘读 / 写</dt>
          <dd>{sample.disk}</dd>
          <dt>进程数</dt>
          <dd>{sample.pids}</dd>
        </dl>
      )}
      {visible &&
        (visible.length > 0 ? (
          <pre tabIndex={0} className="docker-log" aria-label="容器日志内容">
            {visible.join("\n")}
          </pre>
        ) : (
          <p>{lines?.length ? "没有匹配的日志" : "当前没有日志"}</p>
        ))}
      {!canRead && <p className="docker-hint">只有运行中的容器可以采样资源。</p>}
    </div>
  );
}

function loopbackPort(ports: string) {
  const match = /^127\.0\.0\.1:([1-9][0-9]{0,4})->([1-9][0-9]{0,4})\/tcp(?![\s\S])/u.exec(ports);
  if (match && Number(match[1]) <= 65535 && Number(match[2]) <= 65535)
    return `127.0.0.1:${match[1]}`;
}

export default function DockerDetails({ data, row, logs, receipt, close }: Props) {
  const [showLogs, setShowLogs] = useState(logs);
  const scope = useRef<symbol | undefined>(undefined);
  const rendered = useRef<symbol | undefined>(undefined);
  const tabVisit = useRef<symbol | undefined>(undefined);
  const frame = Symbol();
  const [status, setStatus] = useState("");
  const [retired, setRetired] = useState(false);
  const address =
    data.overrideSource === null &&
    row.state === "running" &&
    receipt?.value === data &&
    data.containers.includes(row) &&
    receipt.current() &&
    receipt.fresh()
      ? loopbackPort(row.ports)
      : undefined;
  useLayoutEffect(() => {
    rendered.current = frame;
    return () => {
      rendered.current = undefined;
    };
  });
  useLayoutEffect(() => {
    tabVisit.current = Symbol();
    setStatus("");
    return () => {
      tabVisit.current = undefined;
    };
  }, [showLogs]);
  useLayoutEffect(() => {
    const owner = Symbol();
    scope.current = owner;
    setRetired(false);
    setStatus("");
    const hidden = () => {
      if (document.hidden) {
        scope.current = undefined;
        setRetired(true);
        setStatus("");
      }
    };
    document.addEventListener("visibilitychange", hidden);
    const remaining = receipt?.remaining() ?? 0;
    const timer = remaining
      ? window.setTimeout(() => {
          if (scope.current !== owner) return;
          scope.current = undefined;
          setRetired(true);
          setStatus("");
        }, remaining)
      : undefined;
    return () => {
      scope.current = undefined;
      window.clearTimeout(timer);
      document.removeEventListener("visibilitychange", hidden);
    };
  }, [data, row, receipt]);

  async function copyAddress() {
    const owner = scope.current;
    const tab = tabVisit.current;
    const current = () =>
      !!owner &&
      scope.current === owner &&
      !!tab &&
      tabVisit.current === tab &&
      !document.hidden &&
      receipt?.current() &&
      receipt.fresh();
    if (!address || showLogs || rendered.current !== frame || !current()) return;
    try {
      await navigator.clipboard.writeText(address);
      if (current()) setStatus("已复制回环地址。");
    } catch {
      if (current()) setStatus("无法复制，可以手动选中地址。");
    }
  }

  function selectLogs(next: boolean) {
    if (next === showLogs) return;
    tabVisit.current = undefined;
    setShowLogs(next);
  }

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) {
          scope.current = undefined;
          close();
        }
      }}
    >
      <DialogContent className="docker-dialog">
        <header className="dialog-head">
          <DialogTitle>{row.name}</DialogTitle>
          <DialogDescription>
            {data.context} · {row.id.slice(0, 12)}
          </DialogDescription>
        </header>
        <div className="docker-tabs" role="group" aria-label="容器详情">
          <button aria-pressed={!showLogs} onClick={() => selectLogs(false)}>
            概览与资源
          </button>
          <button aria-pressed={showLogs} onClick={() => selectLogs(true)}>
            日志
          </button>
        </div>
        {!showLogs && !retired && address && (
          <div className="ops-note">
            <code>{address}</code>{" "}
            <Button type="button" variant="outline" size="sm" onClick={() => void copyAddress()}>
              复制回环地址
            </Button>
            <p>来自本次清单的 TCP 映射，不验证服务可达或项目归属。</p>
            {status && <p role="status">{status}</p>}
          </div>
        )}
        <DetailBody key={showLogs ? "logs" : "stats"} data={data} row={row} logs={showLogs} />
      </DialogContent>
    </Dialog>
  );
}
