import { useEffect, useRef } from "react";
import { containerStates, type ComposeFile, type ProjectServices } from "../api/projectServices";
import { Button } from "./ui/button";
import { DialogClose, DialogDescription, DialogTitle } from "./ui/dialog";

export type ComposeReview = {
  directory: string;
  file: ComposeFile;
  from: "direct" | "summary";
  result?: ProjectServices | null;
};

function Counts({ report }: { report: ProjectServices }) {
  const { observedAt, states } = report;
  const entries = Object.keys(containerStates) as (keyof typeof containerStates)[];
  const total = Object.values(states).reduce((sum, count) => sum + count, 0);
  return (
    <>
      <time dateTime={new Date(observedAt).toISOString()}>
        核对时间：{new Date(observedAt).toLocaleString()}
      </time>
      {total ? (
        <div role="status">
          <strong>匹配的容器线索：{total} 个</strong>
          <p>
            {entries
              .filter((state) => states[state])
              .map((state) => containerStates[state] + " " + states[state])
              .join(" · ")}
          </p>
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
}: {
  review: ComposeReview;
  retry: () => void;
  back?: () => void;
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
          只统计当前本机 Docker 引擎中，工作目录和单个配置文件路径标签都吻合的容器。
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
          <Counts report={result} />
        )}
        <p>
          路径标签可自行设置，不能证明项目归属、配置已加载或服务健康。不会登记、启动或停止容器。
        </p>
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
