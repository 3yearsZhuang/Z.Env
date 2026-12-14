import { useEffect, useRef } from "react";
import {
  containerStates,
  exitCodes,
  healthStates,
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
  result?: ProjectServices | null;
};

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

function Counts({ report, viewAll }: { report: ProjectServices; viewAll?: () => void }) {
  const { observedAt, states } = report;
  const entries = Object.keys(containerStates) as (keyof typeof containerStates)[];
  const total = Object.values(states).reduce((sum, count) => sum + count, 0);
  return (
    <>
      <div className="compose-snapshot">
        <time dateTime={new Date(observedAt).toISOString()}>
          列表时间 {new Date(observedAt).toLocaleString()}
        </time>
        {viewAll && (
          <Button size="xs" variant="link" onClick={viewAll}>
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
  viewAll,
}: {
  review: ComposeReview;
  retry: () => void;
  back?: () => void;
  viewAll?: () => void;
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
        ) : result === null ? (
          <p role="alert">
            无法核对容器线索。请确认项目根目录中只有一个常规 Compose 文件，Docker
            使用本机套接字，且没有设置 DOCKER_HOST、DOCKER_CONTEXT 或 DOCKER_CONFIG。
          </p>
        ) : (
          <Counts report={result} viewAll={viewAll} />
        )}
        <p>路径标签不能证明项目归属或配置已加载。检查通过不保证服务可用。不会登记或启停容器。</p>
      </div>
      <div className="dialog-foot">
        <Button size="sm" variant="outline" disabled={result === undefined} onClick={retry}>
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
