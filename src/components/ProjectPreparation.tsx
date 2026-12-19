import type { ReactNode } from "react";
import type { Finding, ReadinessReport } from "../api/projectReadiness";
import { headline, preparation, relevant } from "../lib/projectReadiness";
import { Button } from "./ui/button";
import { DialogClose, DialogDescription, DialogTitle } from "./ui/dialog";

interface Props {
  directory: string;
  dirty: boolean;
  report?: ReadinessReport;
  npmResult?: string;
  error: string;
  refresh: () => void;
  action: (item: Finding) => ReactNode;
  onLaunch?: () => void;
}

export default function ProjectPreparation({
  directory,
  dirty,
  report,
  npmResult,
  error,
  refresh,
  action,
  onLaunch,
}: Props) {
  const items = report?.domains.filter(relevant);
  return (
    <>
      <div className="dialog-head">
        <DialogTitle>准备开发 · 只读预览</DialogTitle>
        <DialogDescription>
          仅展示磁盘声明。安装、写入和启动服务需单独确认；打开工具也需另行选择并确认。
        </DialogDescription>
      </div>
      <div className="dialog-body">
        <code className="preparation-directory">{directory}</code>
        {dirty && <p className="needs-review">编辑器有未保存的改动，本次预览仅使用磁盘内容。</p>}
        {error ? (
          <p role="alert">{error}</p>
        ) : !items ? (
          <p role="status">正在重新读取项目文件…</p>
        ) : !items.length ? (
          <p>未发现支持的声明，暂时没有准备建议。</p>
        ) : (
          <ol aria-label="准备建议与影响范围">
            {items.map((item) => {
              const { scope, note } = preparation(item);
              return (
                <li key={item.domain}>
                  <div>
                    <strong>{headline(item)}</strong>
                    {item.status === "pending" ? (
                      action(item)
                    ) : (
                      <span className={item.nextAction === "reviewFiles" ? "needs-review" : ""}>
                        {scope}
                      </span>
                    )}
                  </div>
                  <p>
                    {npmResult &&
                    item.domain === "dependencies" &&
                    item.status === "pending" &&
                    item.evidence.includes("package-lock.json")
                      ? npmResult
                      : note}
                  </p>
                  {item.status === "pending" && <span>{scope}</span>}
                  <code>
                    {item.status === "pending" && " · "}
                    {item.evidence.join("、")}
                  </code>
                </li>
              );
            })}
          </ol>
        )}
      </div>
      <div className="dialog-foot">
        <Button size="sm" variant="outline" disabled={!report && !error} onClick={refresh}>
          重新预览
        </Button>
        <DialogClose asChild>
          <Button variant={onLaunch ? "outline" : "default"} size="sm">
            返回项目
          </Button>
        </DialogClose>
        {onLaunch && (
          <Button size="sm" onClick={onLaunch}>
            预览打开终端或 IDE
          </Button>
        )}
      </div>
    </>
  );
}
