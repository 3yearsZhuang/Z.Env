import { lazy, Suspense, useLayoutEffect, useMemo, useRef, useState } from "react";
import type {
  PythonCandidate,
  PythonProjectEnvironment,
  VirtualEnvironment,
} from "../api/pythonProject";
import { projectDirectory } from "../lib/recentProjects";
import { useModules } from "../lib/modules";
import { evidenceWindow, useExpiredEvidence, type EvidenceWindow } from "../lib/projectEvidence";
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
  refreshing: boolean;
  snapshotObservedAt: number;
  evidenceCurrent: () => boolean;
  onFinished: (bound: boolean) => void;
}

type PythonOffer = { version: string; current: () => boolean; evidence: EvidenceWindow };
type PythonIntent = { version: string; current: () => boolean; offer: PythonOffer };
type LegacyPlan = { target: PythonCandidate | "install"; entry: object };
type DialogOwner = PythonIntent | LegacyPlan;

export default function PythonProjectReport({
  report,
  path,
  stale,
  canPlan,
  refreshing,
  snapshotObservedAt,
  evidenceCurrent,
  onFinished,
}: Props) {
  const [legacy, setLegacy] = useState<LegacyPlan>();
  const { virtualEnvironment: env, selection, requirementState: state } = report;
  const { catalog } = useModules();
  const activeOffer = useRef<PythonOffer | undefined>(undefined);
  const dialogOwner = useRef<DialogOwner | undefined>(undefined);
  const legacyEntry = useMemo(() => ({}), [report, path, stale, canPlan]);
  const activeLegacyEntry = useRef<object | undefined>(undefined);
  useLayoutEffect(() => {
    activeLegacyEntry.current = legacyEntry;
    return () => {
      activeLegacyEntry.current = undefined;
    };
  }, [legacyEntry]);
  useLayoutEffect(
    () => () => {
      dialogOwner.current = undefined;
    },
    [],
  );
  const [receipt, setReceipt] = useState<{
    offer: PythonOffer;
    snapshotId: string;
    verified: boolean;
    evidence: EvidenceWindow;
  }>();
  const receiptExpired = useExpiredEvidence(receipt?.evidence);
  const activeReceipt = useRef<typeof receipt>(undefined);
  const [intent, setIntent] = useState<PythonIntent>();
  const [submitted, setSubmitted] = useState<PythonIntent>();
  const [background, setBackground] = useState(false);
  const offer = useMemo(() => {
    const version = selection.requirement;
    if (
      !canPlan ||
      stale ||
      catalog?.platform !== "macos" ||
      report.projectDirectory !== projectDirectory(path) ||
      !report.inventoryComplete ||
      state !== "supported" ||
      env?.state !== "absent" ||
      selection.kind !== "mise" ||
      selection.path !== path ||
      !version ||
      !/^3\.(?:[89]|[1-9][0-9])\.(?:0|[1-9][0-9]{0,3})$/u.test(version) ||
      !report.declarations.some(
        (row) =>
          row.path === path &&
          (row.source === "mise tools.python" || row.source === "mise tools.core:python"),
      ) ||
      !report.declarations.every(
        (row) =>
          row.supported && (row.requirement === version || row.requirement === "==" + version),
      ) ||
      report.candidates.some((row) => row.requirementMatch !== "mismatch")
    )
      return;
    const evidence = evidenceWindow(report.observedAt, snapshotObservedAt);
    const currentOffer: PythonOffer = {
      version,
      evidence,
      current: () => activeOffer.current === currentOffer && evidenceCurrent() && evidence.fresh(),
    };
    return currentOffer;
  }, [
    canPlan,
    stale,
    catalog,
    path,
    state,
    env,
    selection,
    report,
    evidenceCurrent,
    snapshotObservedAt,
  ]);
  const offerExpired = useExpiredEvidence(offer?.evidence);
  const retired = !!receipt && receipt.snapshotId === report.snapshotRequestId;
  useLayoutEffect(() => {
    activeOffer.current = offer;
    activeReceipt.current = retired ? receipt : undefined;
    return () => {
      activeOffer.current = undefined;
    };
  }, [offer, retired, receipt]);
  const exact = submitted ?? (intent?.offer === offer ? intent : undefined);
  useLayoutEffect(() => {
    if (intent && !exact && dialogOwner.current === intent) {
      dialogOwner.current = undefined;
      setIntent(undefined);
      setBackground(false);
    }
  }, [intent, exact]);
  function openExact(expected: PythonOffer) {
    if (dialogOwner.current || activeReceipt.current || !expected.current()) return;
    const next: PythonIntent = {
      offer: expected,
      version: expected.version,
      current: () => dialogOwner.current === next && expected.current(),
    };
    activeReceipt.current = undefined;
    setReceipt(undefined);
    dialogOwner.current = next;
    setIntent(next);
  }
  function closeExact(expected: PythonIntent) {
    if (dialogOwner.current !== expected) return;
    dialogOwner.current = undefined;
    setIntent(undefined);
    setSubmitted(undefined);
    setBackground(false);
  }
  function openLegacy(target: LegacyPlan["target"]) {
    if (
      dialogOwner.current ||
      activeReceipt.current ||
      activeLegacyEntry.current !== legacyEntry ||
      stale ||
      !canPlan ||
      !evidenceCurrent()
    )
      return;
    const next = { target, entry: legacyEntry };
    activeReceipt.current = undefined;
    setReceipt(undefined);
    dialogOwner.current = next;
    setLegacy(next);
  }
  function closeLegacy(expected: LegacyPlan) {
    if (dialogOwner.current !== expected) return;
    dialogOwner.current = undefined;
    setLegacy(undefined);
  }
  const plan = legacy?.target;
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
      {background ? (
        <p role="status">Python 安装已在后台执行，请等待本次回执。</p>
      ) : retired ? (
        <p role="status">安装前的清单已失效，请刷新来源与声明。</p>
      ) : stale ? (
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
                onClick={() => openLegacy("install")}
              >
                预览 Python 安装计划
              </Button>
            </div>
            {offerExpired && <p role="status">核对已过期，请刷新来源与声明。</p>}
            {offer && !offerExpired && (
              <Button variant="outline" size="sm" onClick={() => openExact(offer)}>
                使用已声明的 Python {offer.version} 预览安装
              </Button>
            )}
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
                            onClick={() => openLegacy(item)}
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
      {retired && !receiptExpired && !stale && (
        <section aria-label="精确 Python 安装回执">
          <p role="status">
            {receipt.verified
              ? `安装来源已核验 Python ${receipt.offer.version}；尚未重新核对项目解释器。`
              : "安装结果未知。可重新核对项目解释器，不要据此重试安装。"}
          </p>
          <p>项目核对不能确认终端或 IDE 正在使用的解释器。</p>
          <Button
            variant="outline"
            size="sm"
            disabled={refreshing}
            onClick={() => {
              if (
                refreshing ||
                dialogOwner.current ||
                activeReceipt.current !== receipt ||
                !receipt.evidence.fresh() ||
                !evidenceCurrent()
              )
                return;
              activeReceipt.current = undefined;
              onFinished(false);
            }}
          >
            重新核对项目解释器
          </Button>
        </section>
      )}
      {exact && !background && (
        <Suspense fallback={<p role="status">正在加载 Python 操作计划…</p>}>
          <OperationPlanDialog
            toolId="python"
            snapshotRequestId={report.snapshotRequestId}
            installationId={null}
            initialAction="install"
            projectPythonInstall={exact}
            onSubmitted={() => setSubmitted(exact)}
            projectReviewExpired={offerExpired}
            onBackground={() => {
              if (dialogOwner.current === exact) setBackground(true);
            }}
            onClose={() => closeExact(exact)}
            onFinished={(completion) => {
              if (dialogOwner.current !== exact) return;
              closeExact(exact);
              const next = {
                offer: exact.offer,
                snapshotId: report.snapshotRequestId,
                verified: completion === "verifiedExactPythonInstall",
                evidence: evidenceWindow(),
              };
              activeReceipt.current = next;
              setReceipt(next);
            }}
          />
        </Suspense>
      )}
      {legacy && plan && (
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
            projectReviewCurrent={() =>
              dialogOwner.current === legacy &&
              activeLegacyEntry.current === legacy.entry &&
              evidenceCurrent()
            }
            projectReviewExpired={legacy.entry !== legacyEntry}
            onClose={() => closeLegacy(legacy)}
            onFinished={() => onFinished(plan !== "install")}
          />
        </Suspense>
      )}
    </div>
  );
}
