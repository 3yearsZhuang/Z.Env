import { CopyPlus, Download, FileText, Import, Pencil, Plus, Trash2 } from "lucide-react";
import { replaceTools } from "../api";
import { confirmWrite } from "../lib/confirm";
// 环境预设库区块：内置技术栈卡片 + 我的预设卡片 + 新建 / 导入 / 编辑 / 导出。
// 「项目配置」页用它把预设载入项目，「环境」页用它把预设装到整机；
// 两页共用同一个 localStorage 预设库（经 useUserPresets）。
import { useState } from "react";
import { open } from "@tauri-apps/plugin-dialog";
import { errorMessage, presetImport, presetParseTools, type PresetFile } from "../api";
import { PRESETS } from "../data/presets";
import { applyPresetEdit, hasOtherSections, presetNameClash, presetToToml } from "../lib/preset";
import type { UserPresetsApi } from "../lib/useUserPresets";
import PresetEditorDialog, { type PresetDraft } from "./PresetEditorDialog";
import { Button } from "./ui/button";
import FlipDeck from "./FlipDeck";
import "./PresetLibrary.css";

/** 卡片被点击后交给页面的载荷：toml 为 mise.toml 文本，工具清单由页面按需解析 */
export interface PresetChoice {
  name: string;
  description: string;
  toml: string;
}

interface Props {
  /** 页面级 useUserPresets() 实例（同页只能有一份，故由页面持有后传入） */
  presets: UserPresetsApi;
  /** 「我的预设」无描述时的卡片副标题，说明点击后会发生什么 */
  useHint: string;
  /** 禁用「点击卡片」安装入口（另一路安装任务占用通道时由环境页传入） */
  useDisabled?: boolean;
  /** 禁用时的按钮提示文案 */
  useDisabledHint?: string;
  /** 点击卡片 */
  onUse: (choice: PresetChoice) => void;
  /** 点击卡片上的导出按钮 */
  onExport: (choice: PresetChoice) => void;
  onSharePreview?: (choice: PresetChoice, builtIn: boolean) => void;
  /** 预设文件已导入并收录进预设库 */
  onImported: (file: PresetFile) => void;
  onError: (message: string) => void;
}

export default function PresetLibrary({
  presets,
  useHint,
  useDisabled,
  useDisabledHint,
  onUse,
  onExport,
  onSharePreview,
  onImported,
  onError,
}: Props) {
  const { userPresets, persist, remove, remember } = presets;

  // 编辑器草稿：null = 关闭；isNew 区分新建与修改
  const [draft, setDraft] = useState<PresetDraft | null>(null);
  const [saving, setSaving] = useState(false);
  const [importing, setImporting] = useState(false);

  async function handleImport() {
    if (importing) return;
    setImporting(true);
    try {
      const picked = await open({
        multiple: false,
        title: "选择环境预设文件",
        filters: [{ name: "Z.Env 环境预设", extensions: ["toml"] }],
      });
      if (!picked || typeof picked !== "string") return;
      const file = await presetImport(picked);
      if (!(await remember(file))) return;
      onImported(file);
    } catch (e) {
      onError(errorMessage(e));
    } finally {
      setImporting(false);
    }
  }
  async function deletePreset(name: string) {
    try {
      if (
        await confirmWrite(`从本机预设库中删除「${name}」？已保存的项目文件不会改动。`, {
          title: "删除预设",
          okLabel: "删除",
        })
      )
        remove(name);
    } catch (e) {
      onError(errorMessage(e));
    }
  }

  /** 新建：从一份空白草稿开始 */
  function openCreate() {
    setDraft({ isNew: true, name: "", description: "", tools: [{ name: "", version: "" }] });
  }

  /** 以某份预设为模板另存（内置卡片点「编辑」走这里） */
  function openCopyAs(
    name: string,
    description: string,
    tools: { name: string; version: string }[],
  ) {
    setDraft({
      isNew: true,
      name: `${name} 副本`,
      description,
      tools: tools.length > 0 ? tools : [{ name: "", version: "" }],
    });
  }

  /** 修改已有预设：先把它的 [tools] 解析出来填进表单 */
  async function openEdit(name: string, content: string, description: string) {
    try {
      const tools = await presetParseTools(content);
      setDraft({
        isNew: false,
        name,
        description,
        tools: tools.length > 0 ? tools : [{ name: "", version: "" }],
        originalContent: content,
        originalName: name,
      });
    } catch (e) {
      onError(errorMessage(e));
    }
  }

  /**
   * 落库。新建 / 同名覆盖 / 改名三种情况都在 applyPresetEdit 里一次算完，
   * 避免 save 与 remove 连调时各自基于同一份过期快照互相覆盖。
   */
  async function handleEditorSave(values: {
    name: string;
    description: string;
    tools: { name: string; version: string }[];
  }) {
    if (!draft || saving) return;
    const clash = presetNameClash(userPresets, values.name, draft.originalName);
    setSaving(true);
    try {
      if (clash && !(await confirmWrite(`已存在同名预设「${values.name}」，覆盖它吗？`))) return;
      const content = await replaceTools(
        draft.originalContent ?? "",
        Object.fromEntries(values.tools.map((t) => [t.name, t.version])),
      );
      persist(
        applyPresetEdit(
          userPresets,
          {
            name: values.name,
            description: values.description,
            tools: values.tools,
            ...(draft.originalContent && draft.originalName
              ? { original: { name: draft.originalName, content: draft.originalContent } }
              : {}),
          },
          content,
        ),
      );
      setDraft(null);
    } catch (e) {
      onError(errorMessage(e));
    } finally {
      setSaving(false);
    }
  }

  function presetRow(choice: PresetChoice, tools?: Record<string, string>) {
    const editTitle = tools ? "以这份预设为模板新建一份" : "修改这份预设";
    return (
      <div key={choice.name} className="preset-entry" aria-label={choice.name}>
        <button
          type="button"
          className="preset-card"
          disabled={useDisabled || importing}
          title={useDisabled ? useDisabledHint : useHint}
          onClick={() => onUse(choice)}
        >
          <strong>{choice.name}</strong>
          <span>{choice.description || useHint}</span>
          {tools && (
            <code>
              {Object.entries(tools)
                .map(([name, version]) => (version === "latest" ? name : `${name} ${version}`))
                .join(" · ")}
            </code>
          )}
        </button>
        <div className="preset-actions">
          <Button
            variant="ghost"
            size="icon-xs"
            aria-label={editTitle}
            title={editTitle}
            onClick={() =>
              tools
                ? openCopyAs(
                    choice.name,
                    choice.description,
                    Object.entries(tools).map(([name, version]) => ({ name, version })),
                  )
                : void openEdit(choice.name, choice.toml, choice.description)
            }
          >
            {tools ? <CopyPlus size={15} /> : <Pencil size={15} />}
          </Button>
          <Button
            variant="ghost"
            size="icon-xs"
            aria-label="导出预设"
            title="导出为可分享的预设文件"
            onClick={() => onExport(choice)}
          >
            <Download size={15} />
          </Button>
          {onSharePreview && (
            <Button
              variant="ghost"
              size="icon-xs"
              aria-label="预览可分享的精确版本"
              title="预览可分享的精确版本"
              onClick={() => onSharePreview(choice, !!tools)}
            >
              <FileText size={15} />
            </Button>
          )}
          {!tools && (
            <Button
              variant="danger"
              size="icon-xs"
              aria-label="删除预设"
              title="删除该预设"
              onClick={() => void deletePreset(choice.name)}
            >
              <Trash2 size={15} />
            </Button>
          )}
        </div>
      </div>
    );
  }
  return (
    <section className="preset-library" aria-label="预设库">
      <div className="preset-library-head">
        <div>
          <h2>内置预设</h2>
          <p>{useDisabled && useDisabledHint ? useDisabledHint : useHint}</p>
        </div>
        <div className="preset-actions">
          <Button variant="outline" size="sm" onClick={openCreate}>
            <Plus size={14} />
            新建预设
          </Button>
          <Button variant="outline" size="sm" onClick={handleImport} disabled={importing}>
            <Import size={14} />
            {importing ? "正在导入…" : "导入预设"}
          </Button>
        </div>
      </div>
      <FlipDeck className="preset-entries" label="内置预设">
        {PRESETS.map(({ name, desc, tools }) =>
          presetRow({ name, description: desc, toml: presetToToml(tools) }, tools),
        )}
      </FlipDeck>
      {userPresets.length > 0 && (
        <>
          <h2>我的预设</h2>
          <FlipDeck className="preset-entries" label="我的预设">
            {userPresets.map(({ name, description, content }) =>
              presetRow({ name, description: description ?? "", toml: content }),
            )}
          </FlipDeck>
        </>
      )}

      <PresetEditorDialog
        draft={draft}
        saving={saving}
        hasExtraSections={draft?.originalContent ? hasOtherSections(draft.originalContent) : false}
        onClose={() => {
          if (!saving) setDraft(null);
        }}
        onSave={handleEditorSave}
      />
    </section>
  );
}
