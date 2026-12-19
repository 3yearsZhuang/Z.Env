import { useRef, useState } from "react";
import { readProjectConfig, writeProjectConfig, installAllProject } from "../api";
import { isProjectConfigAt, projectDirectory } from "./recentProjects";

/** 路径、原始版本与草稿组成同一个会话；慢请求不能覆盖后载入的项目。 */
export function useProjectEditor() {
  const [state, setState] = useState({
    path: "",
    content: "",
    original: null as string | null,
    target: null as string | null,
  });
  const generation = useRef(0);
  const revision = useRef(0);
  // 失败后直接点「读取配置」仍是同一选择。重新读取已打开的文件也要核对原目录。
  const selection = useRef<{ path: string; directory: string } | null>(null);
  function close() {
    selection.current = null;
    revision.current++;
    generation.current++;
    setState({ path: "", content: "", original: null, target: null });
  }
  function setPath(path: string) {
    revision.current++;
    generation.current++;
    setState((s) => ({ ...s, path, target: null }));
  }
  function setContent(value: React.SetStateAction<string>) {
    revision.current++;
    setState((s) => ({ ...s, content: typeof value === "function" ? value(s.content) : value }));
  }
  async function load(path: string, { requireExactDirectory = false } = {}) {
    revision.current++;
    const request = ++generation.current;
    if (requireExactDirectory) selection.current = { path, directory: path };
    else if (selection.current?.path !== path) selection.current = null;
    const expectedDirectory = selection.current?.directory;
    const doc = await readProjectConfig(path, expectedDirectory);
    if (request !== generation.current) return false;
    if (expectedDirectory && !isProjectConfigAt(expectedDirectory, doc.path))
      throw new Error("会话目录已变化，未切换项目。请重新选择项目目录。");
    selection.current = { path: doc.path, directory: projectDirectory(doc.path) };
    revision.current++;
    setState({ path: doc.path, target: doc.path, content: doc.content, original: doc.original });
    return true;
  }
  async function save(install = false) {
    if (!state.target) throw new Error("请先载入项目，再保存或安装");
    const request = generation.current;
    let result;
    try {
      result = await (install ? installAllProject : writeProjectConfig)(
        state.target,
        state.content,
        state.original,
      );
    } catch (error) {
      // 配置可能已保存而安装失败；确认磁盘内容一致后更新基线，允许直接重试。
      if (install) {
        const current = await readProjectConfig(state.target, projectDirectory(state.target)).catch(
          () => null,
        );
        if (
          request === generation.current &&
          current?.path === state.target &&
          current.original === state.content
        ) {
          setState((s) => ({ ...s, original: state.content }));
        }
      }
      throw error;
    }
    if (request === generation.current) setState((s) => ({ ...s, original: state.content }));
    return result;
  }
  async function transform(edit: (content: string) => Promise<string>) {
    const expected = revision.current;
    const content = await edit(state.content);
    if (expected !== revision.current) throw new Error("配置已改变，请重新执行此操作");
    setContent(content);
  }
  return { ...state, setPath, setContent, load, save, transform, close };
}
