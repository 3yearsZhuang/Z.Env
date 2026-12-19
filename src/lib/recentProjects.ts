import { useCallback, useEffect, useState } from "react";

const KEY = "zenv:recent-projects";
const LIMIT = 3;

export function projectName(path: string) {
  return path.split(/[\\/]/).filter(Boolean).pop() || path;
}

// 只从编辑器成功读取的目标文件中提取父目录，不把输入框或草稿当成已打开的项目。
export function projectDirectory(target: string) {
  const end = target.startsWith("/")
    ? target.lastIndexOf("/")
    : Math.max(target.lastIndexOf("/"), target.lastIndexOf("\\"));
  if (end < 0) return "";
  const dir = target.slice(0, end);
  return !dir || /^(?:\\\\\?\\)?[a-z]:$/i.test(dir) ? target.slice(0, end + 1) : dir;
}

// 比较时仅补齐 Windows 绝对盘符和 UNC 的扩展前缀。显示、保存和调用 AI 仍用原生回执。
function pathKey(path: string) {
  if (/^[a-z]:\\/i.test(path)) return "\\\\?\\" + path;
  if (/^\\\\(?![.?]\\)[^\\/:]+\\[^\\/:]+(?:\\|$)/.test(path)) return "\\\\?\\UNC\\" + path.slice(2);
  return path;
}

function directoryPrefix(path: string) {
  const separator = path.startsWith("/") ? "/" : "\\";
  return pathKey(path) + (path.endsWith(separator) ? "" : separator);
}

export function sameProjectDirectory(a: string, b: string) {
  return !!a && !!b && directoryPrefix(a) === directoryPrefix(b);
}

export function isProjectConfigAt(directory: string, file: string) {
  const prefix = directoryPrefix(directory);
  const target = pathKey(file);
  return target === prefix + "mise.toml" || target === prefix + ".mise.toml";
}

function readRecent(): string[] {
  try {
    const stored: unknown = JSON.parse(localStorage.getItem(KEY) ?? "[]");
    if (Array.isArray(stored)) {
      const paths = stored.filter((p): p is string => typeof p === "string" && !!p.trim());
      return [...new Set(paths)].slice(0, LIMIT);
    }
  } catch {
    // 记录不可用时仍可打开和编辑项目。
  }
  return [];
}

export function useRecentProjects(preview: boolean) {
  const [paths, setPaths] = useState<string[]>(() => (preview ? [] : readRecent()));
  const remember = useCallback((path: string) => {
    if (!path) return;
    setPaths((prev) =>
      prev[0] === path ? prev : [path, ...prev.filter((p) => p !== path)].slice(0, LIMIT),
    );
  }, []);
  const forget = (path: string) => setPaths((prev) => prev.filter((p) => p !== path));

  useEffect(() => {
    if (preview) return;
    try {
      if (paths.length) localStorage.setItem(KEY, JSON.stringify(paths));
      else localStorage.removeItem(KEY);
    } catch {
      // 受限的 WebView 只保留本次会话记录。
    }
  }, [paths, preview]);

  return { paths, remember, forget };
}
