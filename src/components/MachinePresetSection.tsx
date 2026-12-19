// 「环境」页的环境预设区块：选一套配方，一键装到整机（不依赖任何项目）。
// 项目级用法（把预设装进某个项目）在「项目配置」页；两页共用同一份预设库。
import { useLayoutEffect, useMemo, useRef, useState } from "react";
import {
  errorMessage,
  listTools,
  presetParseTools,
  recipePreview,
  type PresetFile,
  type PresetTool,
  type RecipeReport,
} from "../api";
import type { Navigate } from "../lib/nav";
import { presetToToml, toolsOf } from "../lib/preset";
import { installChannelGate } from "../lib/installChannel";
import { exportPresetFile } from "../lib/presetFileIO";
import type { MachineInstallApi } from "../lib/useMachineInstall";
import { useUserPresets } from "../lib/useUserPresets";
import PresetLibrary, { type PresetChoice } from "./PresetLibrary";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "./ui/dialog";
import { Notice } from "./ui/notice";
import { Button } from "./ui/button";

interface Props {
  /** 切到别的 tab（弹窗里给出「装到某个项目」的出口） */
  onNavigate?: Navigate;
  /** 安装 API 由页面持有：与快照重建共用同一份 busy 状态（互斥）与事件订阅 */
  installApi: MachineInstallApi;
  /** 快照重建进行中（同一安装通道被占用，本区块入口须让位） */
  channelBusy?: boolean;
  sharePreviewActive?: boolean;
}

export default function MachinePresetSection({
  onNavigate,
  installApi,
  channelBusy,
  sharePreviewActive = true,
}: Props) {
  const presets = useUserPresets();
  const { installLog, setInstallLog, installBusy, logRef, install } = installApi;

  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const [share, setShare] = useState<{
    id: object;
    text?: string;
    omitted?: number;
    failed?: boolean;
  }>();
  const currentShare = useRef<object | undefined>(undefined);
  const shareVisit = useRef<object | undefined>(undefined);
  const renderedShareVisit = useMemo(
    () => (sharePreviewActive ? {} : undefined),
    [sharePreviewActive],
  );
  const stillSelected = useRef<(() => boolean) | undefined>(undefined);
  const currentPresets = useRef(presets.userPresets);
  useLayoutEffect(() => {
    currentPresets.current = presets.userPresets;
    if (currentShare.current && stillSelected.current && !stillSelected.current()) {
      currentShare.current = undefined;
      setShare(undefined);
    }
  }, [presets.userPresets]);
  useLayoutEffect(() => {
    shareVisit.current = renderedShareVisit;
    return () => {
      shareVisit.current = undefined;
      currentShare.current = undefined;
    };
  }, [renderedShareVisit]);
  useLayoutEffect(() => {
    if (!sharePreviewActive) setShare(undefined);
    const onHidden = () => {
      if (!document.hidden) return;
      currentShare.current = undefined;
      setShare(undefined);
    };
    document.addEventListener("visibilitychange", onHidden);
    return () => document.removeEventListener("visibilitychange", onHidden);
  }, [sharePreviewActive]);

  async function previewShare(choice: PresetChoice, builtIn: boolean) {
    const visit = shareVisit.current;
    const samePreset = () =>
      builtIn ||
      currentPresets.current.some(
        (preset) =>
          preset.name === choice.name &&
          preset.content === choice.toml &&
          (preset.description ?? "") === choice.description,
      );
    if (
      !visit ||
      visit !== renderedShareVisit ||
      currentShare.current ||
      document.hidden ||
      !samePreset()
    )
      return;
    const id = {};
    currentShare.current = id;
    stillSelected.current = samePreset;
    setShare({ id });
    const owns = () =>
      currentShare.current === id && shareVisit.current === visit && !document.hidden;
    try {
      if (choice.toml.length > 16 * 1024) throw new Error();
      const tools = await presetParseTools(choice.toml);
      if (!owns()) return;
      if (!samePreset() || !Array.isArray(tools) || tools.length > 64) throw new Error();
      const pins: Record<string, string> = {};
      for (const name of ["node", "python"] as const) {
        const matches = tools.filter((tool) => tool?.name === name);
        const version = matches[0]?.version;
        if (
          matches.length === 1 &&
          typeof version === "string" &&
          /^(?:0|[1-9][0-9]{0,3})\.(?:0|[1-9][0-9]{0,3})\.(?:0|[1-9][0-9]{0,3})$(?![\s\S])/u.test(
            version,
          )
        )
          pins[name] = version;
      }
      setShare({
        id,
        text: Object.keys(pins).length ? presetToToml(pins) : "",
        omitted: tools.length - Object.keys(pins).length,
      });
    } catch {
      if (owns()) setShare({ id, failed: true });
    }
  }

  // 预设装到整机：先预览工具清单与已装状态，再确认安装
  const [pending, setPending] = useState<PresetChoice | null>(null);
  const [previewing, setPreviewing] = useState(false);
  const [completed, setCompleted] = useState(false);
  const [pendingTools, setPendingTools] = useState<PresetTool[]>([]);
  const [installedNames, setInstalledNames] = useState<Set<string> | null>(null);
  const [recipe, setRecipe] = useState<RecipeReport | null>(null);

  /** 打开预设预览弹窗（解析出工具清单）；快照重建占用通道时拒绝进入 */
  async function openInstall(choice: PresetChoice) {
    const gate = installChannelGate(installBusy, channelBusy ?? false, "snapshot");
    if (previewing || installBusy) return;
    if (gate.blocked) {
      setError(gate.blockHint);
      return;
    }
    setPreviewing(true);
    setCompleted(false);
    setError(null);
    setNotice(null);
    try {
      const tools = await presetParseTools(choice.toml);
      if (tools.length === 0) {
        setError(`预设「${choice.name}」里没有可安装的工具`);
        return;
      }
      // 已装状态仅供预览参考，取不到就不标注
      try {
        const all = await listTools();
        setInstalledNames(
          new Set(all.filter((t) => t.versions.some((v) => v.installed)).map((t) => t.name)),
        );
      } catch {
        setInstalledNames(null);
      }
      // 只读配方检查：失败只降级为“未检查”，不阻塞原有安装流程。
      try {
        setRecipe(await recipePreview(tools));
      } catch {
        setRecipe(null);
      }
      setInstallLog([]);
      setPendingTools(tools);
      setPending(choice);
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setPreviewing(false);
    }
  }

  async function confirmInstall() {
    if (!pending || channelBusy || installBusy || completed) return;
    setError(null);
    setNotice(null);
    const total = pendingTools.length;
    const ok = await install(pendingTools);
    setCompleted(ok === total);
    if (ok === total) setNotice(`「${pending.name}」整机安装完成：成功 ${ok}/${total}`);
    else setError(`「${pending.name}」安装未全部完成：成功 ${ok}/${total}，成功的工具已保留`);
    if (ok < total) {
      setInstallLog((prev) => [...prev, `${total - ok} 个工具未装成功，详见上方日志`]);
    }
  }

  async function handleExportPreset(choice: PresetChoice) {
    setError(null);
    setNotice(null);
    try {
      const msg = await exportPresetFile(choice.name, choice.description, choice.toml);
      if (msg) setNotice(msg);
    } catch (e) {
      setError(errorMessage(e));
    }
  }

  return (
    <>
      {previewing && <p className="setting-desc">正在核对预设中的工具与版本…</p>}
      {!pending && error && (
        <Notice tone="error" onDismiss={() => setError(null)}>
          {error}
        </Notice>
      )}
      {!pending && notice && (
        <Notice tone="success" onDismiss={() => setNotice(null)}>
          {notice}
        </Notice>
      )}

      <PresetLibrary
        presets={presets}
        useHint="点击预览并装到整机"
        useDisabled={channelBusy || previewing || installBusy}
        useDisabledHint={channelBusy ? "快照重建进行中，暂不能安装预设" : "正在处理预设，请稍候"}
        onUse={(choice) => void openInstall(choice)}
        onExport={(choice) => void handleExportPreset(choice)}
        onSharePreview={
          sharePreviewActive ? (choice, builtIn) => void previewShare(choice, builtIn) : undefined
        }
        onImported={(file: PresetFile) =>
          void openInstall({
            name: file.name,
            description: file.description ?? "",
            toml: presetToToml(toolsOf(file.tools)),
          })
        }
        onError={setError}
      />

      <Dialog
        open={sharePreviewActive && !!share}
        onOpenChange={(open) => {
          if (!open && share && currentShare.current === share.id) {
            currentShare.current = undefined;
            setShare(undefined);
          }
        }}
      >
        <DialogContent>
          <DialogTitle>可分享的精确版本片段</DialogTitle>
          <DialogDescription>
            仅显示明确的 Node.js / Python
            精确版本声明；不包含预设名称、描述或其他配置，不验证运行时。
          </DialogDescription>
          {share?.failed ? (
            <p role="status">无法生成此预设的精确版本片段。</p>
          ) : share?.text === undefined ? (
            <p role="status">正在核对预设声明…</p>
          ) : (
            <>
              {share.text ? (
                <pre className="whitespace-pre-wrap">{share.text}</pre>
              ) : (
                <p>此预设没有符合条件的精确版本。</p>
              )}
              <p>未纳入 {share.omitted} 项工具声明。</p>
            </>
          )}
        </DialogContent>
      </Dialog>

      <Dialog
        open={pending !== null}
        onOpenChange={(o) => {
          if (!o && !installBusy) setPending(null);
        }}
      >
        <DialogContent className="w-[520px] p-0" showClose={!installBusy}>
          <div className="dialog-head">
            <DialogTitle>装到整机</DialogTitle>
            <DialogDescription className="setting-desc">
              {pending ? `${pending.name} · 共 ${pendingTools.length} 个工具` : ""}
            </DialogDescription>
          </div>
          <div className="dialog-body">
            {pending && (
              <>
                <div className="dialog-tip">
                  安装到本机 mise，保留项目的 mise.toml。安装后请指定项目版本或设为全局默认。
                </div>
                {recipe && (
                  <div className="dialog-tip" role="status">
                    配方检查：{recipe.steps.filter((s) => s.disposition === "reuse").length}{" "}
                    项可复用、
                    {recipe.steps.filter((s) => s.disposition === "install").length} 项可安装、
                    {
                      recipe.steps.filter((s) => !["reuse", "install"].includes(s.disposition))
                        .length
                    }{" "}
                    项需人工确认；此检查不改写项目或安装工具。
                  </div>
                )}
                <div className="adopt-list">
                  {pendingTools.map((t) => (
                    <div className="adopt-row" key={t.name}>
                      <span className="adopt-info">
                        {t.name} @ {t.version}
                      </span>
                      {!installedNames ? (
                        <span className="pill muted">安装状态未知</span>
                      ) : installedNames.has(t.name) ? (
                        <span className="pill active">存在已装版本，待校验</span>
                      ) : (
                        <span className="pill muted">未装</span>
                      )}
                    </div>
                  ))}
                </div>
                {channelBusy && <Notice tone="warn">快照重建进行中，暂不能安装预设</Notice>}
                {error && <Notice tone="error">{error}</Notice>}
                {notice && <Notice tone="success">{notice}</Notice>}
                {installLog.length > 0 && (
                  <pre className="terminal" ref={logRef}>
                    {installLog.join("\n")}
                  </pre>
                )}
              </>
            )}
          </div>
          <div className="dialog-foot">
            {installBusy && (
              <Button
                variant="secondary"
                disabled={installApi.cancelRequested}
                onClick={() => void installApi.cancel()}
              >
                {installApi.cancelRequested ? "正在取消…" : "取消安装"}
              </Button>
            )}
            <Button variant="outline" onClick={() => setPending(null)} disabled={installBusy}>
              关闭
            </Button>
            <span style={{ flex: 1 }} />
            {onNavigate && (
              <Button
                variant="secondary"
                onClick={() => {
                  setPending(null);
                  onNavigate("projects");
                }}
                disabled={installBusy}
                title="只想装进某个项目？去项目配置页"
              >
                装到某个项目
              </Button>
            )}
            {!completed && (
              <Button
                variant="default"
                onClick={confirmInstall}
                disabled={installBusy || channelBusy}
              >
                {installBusy ? "安装中…" : "安装到整机"}
              </Button>
            )}
          </div>
        </DialogContent>
      </Dialog>
    </>
  );
}
