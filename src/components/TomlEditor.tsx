// CodeMirror 体积较大且仅项目配置页使用：独立成模块由 ProjectsView 懒加载，
// 使编辑器、StreamLanguage 与 TOML 语言包整体落在异步 chunk，主 bundle 不再背上这部分体积。
// 这里只组装真正需要的扩展（行号、历史、括号匹配、语法高亮），不引入 basicSetup
// 全家桶（autocomplete / lint / search / 多光标指令等），chunk 体积约为原来的三分之一。
import { useEffect, useRef } from "react";
import { Annotation, EditorState } from "@codemirror/state";
import {
  EditorView,
  drawSelection,
  highlightActiveLine,
  highlightActiveLineGutter,
  keymap,
  lineNumbers,
} from "@codemirror/view";
import { defaultKeymap, history, historyKeymap, indentWithTab } from "@codemirror/commands";
import {
  StreamLanguage,
  bracketMatching,
  HighlightStyle,
  indentOnInput,
  syntaxHighlighting,
} from "@codemirror/language";
import { toml } from "@codemirror/legacy-modes/mode/toml";
import { tags } from "@lezer/highlight";

export interface TomlEditorProps {
  value: string;
  onChange: (value: string) => void;
  onSave?: () => void;
}

const externalChange = Annotation.define<boolean>();
const highlighting = HighlightStyle.define([
  { tag: tags.comment, color: "var(--muted-foreground)" },
  { tag: tags.atom, color: "var(--primary)", fontWeight: "600" },
  { tag: [tags.string, tags.number], color: "var(--success)" },
  { tag: tags.propertyName, fontWeight: "500" },
]);

/** 主题直接吃设计令牌：明暗由 <html>.dark 驱动，调用方不再需要传 dark。 */
const zenvTheme = EditorView.theme({
  "&": {
    height: "100%",
    fontSize: "var(--fs-base)",
    backgroundColor: "var(--card)",
    color: "var(--foreground)",
  },
  "&.cm-focused": { outline: "none" },
  ".cm-scroller": { fontFamily: "var(--font-mono)", lineHeight: "1.7", overflow: "auto" },
  ".cm-content": { padding: "16px 0", fontVariantNumeric: "tabular-nums" },
  ".cm-gutters": {
    backgroundColor: "transparent",
    color: "var(--muted-foreground)",
    border: "none",
    paddingInline: "8px",
  },
  ".cm-activeLine": { backgroundColor: "var(--surface-2)" },
  ".cm-activeLineGutter": { backgroundColor: "transparent" },
  ".cm-selectionBackground, &.cm-focused .cm-selectionBackground": {
    backgroundColor: "color-mix(in srgb, var(--primary) 22%, transparent)",
  },
  ".cm-cursor, .cm-dropCursor": { borderLeftColor: "var(--foreground)" },
});

export default function TomlEditor({ value, onChange, onSave }: TomlEditorProps) {
  const host = useRef<HTMLDivElement>(null);
  const view = useRef<EditorView | null>(null);
  // 回调走 ref：编辑器实例只在挂载时创建一次，避免每次渲染重建并丢光标。
  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;
  const onSaveRef = useRef(onSave);
  onSaveRef.current = onSave;

  useEffect(() => {
    const parent = host.current;
    if (!parent) return;
    const instance = new EditorView({
      parent,
      state: EditorState.create({
        doc: value,
        extensions: [
          lineNumbers(),
          highlightActiveLineGutter(),
          highlightActiveLine(),
          history(),
          drawSelection(),
          indentOnInput(),
          bracketMatching(),
          StreamLanguage.define(toml),
          syntaxHighlighting(highlighting),
          EditorView.contentAttributes.of({ "aria-label": "TOML 配置内容", spellcheck: "false" }),
          keymap.of([
            {
              key: "Mod-s",
              run: () => {
                onSaveRef.current?.();
                return true;
              },
            },
            ...defaultKeymap,
            ...historyKeymap,
            indentWithTab,
          ]),
          zenvTheme,
          EditorView.updateListener.of((update) => {
            if (
              update.docChanged &&
              !update.transactions.some((tr) => tr.annotation(externalChange))
            )
              onChangeRef.current(update.state.doc.toString());
          }),
        ],
      }),
    });
    view.current = instance;
    return () => {
      instance.destroy();
      view.current = null;
    };
    // 仅在挂载时创建；value 同步与回调分别由下面的 effect / ref 负责。
  }, []);

  // 同一项目内的预设和绑定可撤销。重新读取项目时，父组件通过会话 key 重置历史。
  useEffect(() => {
    const instance = view.current;
    if (!instance) return;
    const current = instance.state.doc.toString();
    if (current !== value) {
      instance.dispatch({
        changes: { from: 0, to: instance.state.doc.length, insert: value },
        annotations: externalChange.of(true),
      });
    }
  }, [value]);

  return <div className="toml-editor" ref={host} />;
}
