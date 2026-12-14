import { useEffect, useRef } from "react";
import {
  containerStates,
  exitCodes,
  healthStates,
  ProjectServiceError,
  type ComposeFile,
  type ProjectServices,
} from "../api/projectServices";
import { Badge } from "./ui/badge";
import { Button } from "./ui/button";
import { DialogClose, DialogDescription, DialogTitle } from "./ui/dialog";

export type ComposeReview = {
  directory: string;
  file: ComposeFile;
  from: "direct" | "summary";
  result?: ProjectServices | ProjectServiceError;
};

type OpenContainers = (target: "docker" | "containers") => void;

function Failure({
  error,
  open,
  refresh,
}: {
  error: ProjectServiceError;
  open?: OpenContainers;
  refresh?: () => void;
}) {
  const runtime = ["client", "context", "engine", "list", "timeout", "changed"].includes(
    error.code,
  );
  return (
    <div>
      <p role="alert">无法核对容器线索。{error.message}</p>
      {error.code === "projectFiles" && refresh && (
        <Button size="xs" variant="link" onClick={refresh}>
          重新读取项目声明
        </Button>
      )}
      {runtime && open && (
        <Button size="xs" variant="link" onClick={() => open("containers")}>
          查看容器运行时
        </Button>
      )}
    </div>
  );
}

const tones: Partial<Record<string, "danger" | "success" | "warning">> = {
  unhealthy: "danger",
  healthy: "success",
  nonzero: "warning",
};

function CountBadges({
  labels,
  counts,
}: {
  labels: Record<string, string>;
  counts: Record<string, number>;
}) {
  return (
    <dd>
      {Object.entries(labels).map(([key, label]) =>
        counts[key] ? (
          <Badge key={key} variant={tones[key] ?? "muted"}>
            {label} {counts[key]} 个
          </Badge>
        ) : null,
      )}
    </dd>
  );
}

function Details({ report }: { report: ProjectServices }) {
  const { states, details } = report;
  if (details.status === "tooMany")
    return (
      <p className="needs-review">
        运行中和已退出的容器合计超过 {details.limit}{" "}
        个。本次只显示列表状态，未核对健康检查和退出码。
      </p>
    );
  if (details.status === "stateChanged")
    return (
      <p className="needs-review">
        核对期间容器状态发生变化。上方仅显示变化前的列表快照，请重新核对。
      </p>
    );
  if (details.status === "unavailable")
    return <p className="needs-review">无法完整核对容器详情。上方仅显示列表快照，请重新核对。</p>;
  if (!states.running && !states.exited) return null;
  const { health, exits } = details;
  return (
    <dl className="compose-details">
      {states.running && (
        <div>
          <dt>运行中容器的健康检查</dt>
          <CountBadges labels={healthStates} counts={health} />
        </div>
      )}
      {states.exited && (
        <div>
          <dt>已退出容器的退出码</dt>
          <CountBadges labels={exitCodes} counts={exits} />
        </div>
      )}
    </dl>
  );
}

function Counts({ report, open }: { report: ProjectServices; open?: OpenContainers }) {
  const { observedAt, states, details } = report;
  const inspectedAt = details.status === "complete" ? details.inspectedAt : undefined;
  const entries = Object.keys(containerStates) as (keyof typeof containerStates)[];
  const total = Object.values(states).reduce((sum, count) => sum + count, 0);
  return (
    <>
      <div className="compose-snapshot">
        <time dateTime={new Date(observedAt).toISOString()}>
          列表时间 {new Date(observedAt).toLocaleString()}
        </time>
        {inspectedAt !== undefined && (
          <time
            dateTime={new Date(inspectedAt).toISOString()}
            title="详情为单次读取结果，不能排除两次读取之间发生过重启。"
          >
            详情时间 {new Date(inspectedAt).toLocaleTimeString()}
          </time>
        )}
        {open && (
          <Button size="xs" variant="link" onClick={() => open("docker")}>
            查看全部本机容器
          </Button>
        )}
      </div>
      {total ? (
        <div role="status">
          <strong>匹配的容器线索：{total} 个</strong>
          <p>
            {entries
              .filter((state) => states[state])
              .map((state) => containerStates[state] + " " + states[state])
              .join(" · ")}
          </p>
          <Details report={report} />
        </div>
      ) : (
        <p role="status">没有匹配的容器线索。不能据此断定没有相关容器或服务。</p>
      )}
    </>
  );
}

export default function ProjectComposeReview({
  review,
  retry,
  back,
  open,
  refresh,
}: {
  review: ComposeReview;
  retry?: () => void;
  back?: () => void;
  open?: OpenContainers;
  refresh?: () => void;
}) {
  const title = useRef<HTMLHeadingElement>(null);
  useEffect(() => title.current?.focus(), []);
  const { directory, file, result } = review;
  return (
    <>
      <div className="dialog-head">
        <DialogTitle tabIndex={-1} ref={title}>
          Compose 服务 · 只读核对
        </DialogTitle>
        <DialogDescription>
          按工作目录和配置文件路径匹配本机容器，核对 Docker 报告的健康状态和退出码。
        </DialogDescription>
      </div>
      <div className="dialog-body compose-review">
        <code dir="ltr">
          {directory}/{file}
        </code>
        {result === undefined ? (
          <p role="status">正在核对本机容器线索…</p>
        ) : result instanceof ProjectServiceError ? (
          <Failure error={result} open={open} refresh={refresh} />
        ) : (
          <Counts report={result} open={open} />
        )}
        <p>路径标签不能证明项目归属或配置已加载。检查通过不保证服务可用。不会登记或启停容器。</p>
      </div>
      <div className="dialog-foot">
        <Button
          size="sm"
          variant="outline"
          disabled={!retry || result === undefined}
          onClick={retry}
        >
          重新核对
        </Button>
        {back && (
          <Button size="sm" variant="outline" onClick={back}>
            返回准备清单
          </Button>
        )}
        <DialogClose asChild>
          <Button size="sm">完成</Button>
        </DialogClose>
      </div>
    </>
  );
}
