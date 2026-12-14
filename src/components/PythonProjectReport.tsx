import { lazy, Suspense, useState } from "react";
import type {
  PythonCandidate,
  PythonProjectEnvironment,
  VirtualEnvironment,
} from "../api/pythonProject";
import { pythonSourceName } from "../lib/pythonSources";
import { Button } from "./ui/button";

const OperationPlanDialog = lazy(() => import("./OperationPlanDialog"));
const matchLabels = { satisfied: "符合项目要求", mismatch: "版本不匹配", unknown: "匹配情况未知" };
const requirements = {
  unspecified: "项目未声明 Python 版本",
  supported: "已读取版本要求",
  conflict: "声明互相冲突",
  unknown: "部分声明无法解析",
};

function VirtualEnvironmentInfo({ env }: { env?: VirtualEnvironment }) {
  if (!env) return <p>未取得虚拟环境信息</p>;
  if (env.state === "absent") return <p>项目中未发现 .venv</p>;
  if (env.state !== "linked") {
    return (
      <>
        <strong>
          {env.state === "broken"
            ? "引用已失效"
            : env.state === "mismatch"
              ? "基础解释器已变化"
              : "基础解释器待确认"}
        </strong>
        <p className="project-env-note">{env.reason}</p>
      </>
    );
  }
  return (
    <>
      <p>
        {pythonSourceName(env.providerId)} · Python {env.version}
      </p>
      <strong>{matchLabels[env.requirementMatch]}</strong>
      <code>{env.baseExecutable}</code>
    </>
  );
}

interface Props {
  report: PythonProjectEnvironment;
  path: string;
  stale: boolean;
  canPlan: boolean;
  onFinished: (bound: boolean) => void;
}

export default function PythonProjectReport({ report, path, stale, canPlan, onFinished }: Props) {
  const [plan, setPlan] = useState<PythonCandidate | "install" | null>(null);
  const { virtualEnvironment: env, selection, requirementState: state } = report;
  // 先显示已匹配且可绑定的实例。同一组内保留清单原有顺序。
  const priority = (item: PythonCandidate) =>
    (item.requirementMatch === "satisfied" ? 0 : 2) + (item.providerId === "mise" ? 0 : 1);
  const usable = report.candidates
    .filter((item) => item.usable)
    .sort((a, b) => priority(a) - priority(b));
  const other = report.candidates.filter((item) => !item.usable);
  const matched = usable.filter((item) => item.requirementMatch === "satisfied");
  const warn =
    env?.state === "broken" ||
    env?.state === "mismatch" ||
    (env?.state === "linked" && env.requirementMatch === "mismatch");
  const known = state === "supported" || state === "unspecified";
  return (
    <div className="project-env-report">
      {stale ? (
        <p role="status">上次结果已失效，请等待新的 Python 核对结果。</p>
      ) : (
        <>
          {!!report.issues.length && (
            <ul className="project-env-warning" aria-label="Python 项目环境问题">
              {report.issues.map((item) => (
                <li key={item.code}>{item.message}</li>
              ))}
            </ul>
          )}
          <div className="project-env-declarations">
            <section aria-label="Python 项目声明">
              <h3>项目声明</h3>
              {!report.declarations.length || !known ? <p>{requirements[state]}</p> : null}
              {report.declarations.map((item, index) => (
                <div key={index}>
                  <strong title={item.path}>{item.source}</strong> ·{" "}
                  <code>{item.requirement ?? "未知"}</code>
                  {item.reason && <p className="project-env-note">{item.reason}</p>}
                </div>
              ))}
              {selection.reason && <p className="project-env-note">{selection.reason}</p>}
            </section>
            <section
              aria-label="Python 虚拟环境"
              className={warn ? "project-env-mismatch" : undefined}
            >
              <h3>虚拟环境 · .venv</h3>
              <VirtualEnvironmentInfo env={env} />
            </section>
          </div>
          <p className="project-env-note">
            只核对基础解释器的文件引用。绑定会更新 mise 配置，已有 .venv、终端和 IDE 需单独确认。
          </p>
          <section aria-label="Python 本机实例">
            <div className="project-env-heading">
              <h3>
                本机实例
                {state === "supported" && usable.length > 0 && " · " + matched.length + " 个匹配"}
              </h3>
              <Button
                variant="outline"
                size="sm"
                disabled={!canPlan || !known}
                onClick={() => setPlan("install")}
              >
                预览 Python 安装计划
              </Button>
            </div>
            {!report.inventoryComplete &&
              !report.issues.some((i) => i.code === "inventoryIncomplete") && (
                <p className="project-env-note">部分来源未读取，无法确定完整安装情况。</p>
              )}
            {state === "supported" && !matched.length && <p>已核对的实例中没有匹配项。</p>}
            {!usable.length && state !== "supported" && <p>暂无已核对的本机实例。</p>}
            {usable.length > 0 && (
              <ul className="project-env-candidates">
                {usable.map((item) => {
                  const exact =
                    selection.kind === "mise" &&
                    selection.requirement === item.version &&
                    selection.path === path;
                  const canBind =
                    known &&
                    !!item.version &&
                    item.providerId === "mise" &&
                    (state === "unspecified" || item.requirementMatch === "satisfied");
                  return (
                    <li key={item.installationId}>
                      <div>
                        <strong>
                          {pythonSourceName(item.providerId)} · {item.version ?? "未知版本"}
                        </strong>
                        {state !== "unspecified" && (
                          <span>{matchLabels[item.requirementMatch]}</span>
                        )}
                        <code>{item.locator}</code>
                      </div>
                      {canBind ? (
                        exact ? (
                          <span>项目已指定此版本</span>
                        ) : (
                          <Button
                            variant="outline"
                            size="sm"
                            disabled={!canPlan}
                            onClick={() => setPlan(item)}
                          >
                            预览项目绑定
                          </Button>
                        )
                      ) : (
                        item.providerId !== "mise" && <span>仅核对</span>
                      )}
                    </li>
                  );
                })}
              </ul>
            )}
          </section>
          {other.length > 0 && (
            <details>
              <summary>其他来源与别名（{other.length}）</summary>
              <ul>
                {other.map((item) => (
                  <li key={item.installationId}>
                    <strong>{pythonSourceName(item.providerId)}</strong> ·{" "}
                    <code>{item.locator}</code>
                    <p className="project-env-note">{item.reason ?? "实例尚未验证"}</p>
                  </li>
                ))}
              </ul>
            </details>
          )}
        </>
      )}
      {plan && (
        <Suspense fallback={<p role="status">正在加载 Python 操作计划…</p>}>
          <OperationPlanDialog
            toolId="python"
            snapshotRequestId={report.snapshotRequestId}
            installationId={plan === "install" ? null : plan.installationId}
            initialAction={plan === "install" ? "install" : "bind"}
            initialBinding={
              plan === "install"
                ? undefined
                : { strategy: "direct", scope: "project", projectPath: path }
            }
            fixedProjectBinding={
              plan !== "install" && plan.version
                ? { version: plan.version, locator: plan.locator }
                : undefined
            }
            onClose={() => setPlan(null)}
            onFinished={() => onFinished(plan !== "install")}
          />
        </Suspense>
      )}
    </div>
  );
}
