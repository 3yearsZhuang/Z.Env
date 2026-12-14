import { invoke } from "@tauri-apps/api/core";
import type { Runtime } from "./projectReadiness";

export interface Observation {
  executable: string;
  version: string;
}
export interface Comparison {
  projectDirectory: string;
  tool: Runtime;
  version: string;
  requirements: {
    state: "supported" | "unknown" | "conflict" | "unspecified";
    declarations: { file: string; version: string | null }[];
  };
  verdict: "satisfied" | "mismatch" | "unknown";
}

export const observationLifetime = 120_000;

export function beginObservation(tool: Runtime) {
  const nonce = Array.from(crypto.getRandomValues(new Uint8Array(16)), (n) =>
    n.toString(16).padStart(2, "0"),
  ).join("");
  // 命令只含固定代码和本地随机十六进制标记。不拼入目录、项目内容、回执或用户输入。
  const command =
    tool === "node"
      ? 'node -p \'JSON.stringify(["zenv-v1","' +
        nonce +
        '","node",process.cwd(),process.execPath,process.versions.node])\''
      : 'python3 -I -B -S -c \'import json,os,sys;print(json.dumps(["zenv-v1","' +
        nonce +
        '","python",os.getcwd(),sys.executable,sys.version.split()[0]]))\'';
  return { tool, nonce, command, issuedAt: Date.now() };
}
export type Check = ReturnType<typeof beginObservation>;
export function currentCheck(check: Check) {
  const age = Date.now() - check.issuedAt;
  return age >= 0 && age < observationLifetime;
}

const safe = (s: unknown): s is string =>
  typeof s === "string" &&
  s.length > 0 &&
  s.length <= 4096 &&
  !/[\p{Cc}\p{Cf}\u2028\u2029\uD800-\uDFFF]/u.test(s);
export class ObservationError extends Error {}
const invalid = "请只粘贴本次命令输出的完整一行，不要包含终端日志或凭据。";

// 只处理用户显式粘贴的一行；不保留剪贴板正文，不信任其进程来源。
export function parseObservation(text: string, check: Check, directory: string): Observation {
  if (!currentCheck(check)) throw new ObservationError("这次核对已过期，请重新选择工具。");
  if (text.length > 16_384) throw new ObservationError(invalid);
  const line = text.replace(/\r?\n$/, "");
  if (/[\r\n]/.test(line)) throw new ObservationError(invalid);
  let data: unknown;
  try {
    data = JSON.parse(line);
  } catch {
    throw new ObservationError(invalid);
  }
  if (!Array.isArray(data) || data.length !== 6 || data[0] !== "zenv-v1" || !data.every(safe))
    throw new ObservationError(invalid);
  const [, nonce, tool, cwd, executable, version] = data;
  if (nonce !== check.nonce || tool !== check.tool)
    throw new ObservationError("这不是当前工具的核对结果，请使用上方最新命令。");
  if (cwd !== directory)
    throw new ObservationError("目标窗口的工作目录与项目不符，请在已显示的项目根目录重新运行。");
  if (
    !executable.startsWith("/") ||
    executable.includes("://") ||
    executable
      .split("/")
      .slice(1)
      .some((s: string) => !s || s === "." || s === "..") ||
    !(tool === "node" ? /\/node(?:js)?$/ : /\/python(?:3(?:\.\d+)?)?$/i).test(executable) ||
    !/^(?:0|[1-9]\d{0,8})(?:\.(?:0|[1-9]\d{0,8})){2}$/.test(version) ||
    (tool === "python" && !version.startsWith("3."))
  )
    throw new ObservationError(invalid);
  return { executable, version };
}

const files = {
  node: ["mise.toml", ".mise.toml", ".tool-versions", ".nvmrc", ".node-version", "package.json"],
  python: ["mise.toml", ".mise.toml", ".tool-versions", ".python-version", "pyproject.toml"],
};

// 原生端只接收已载入的项目目录、工具枚举和三段版本，不接收目标路径或粘贴原文。
export async function compareRuntime(path: string, tool: Runtime, version: string) {
  const result = await invoke<Comparison>("project_compare_runtime", { path, tool, version });
  const requirements = result?.requirements;
  const items = requirements?.declarations;
  if (
    result?.projectDirectory !== path ||
    result.tool !== tool ||
    result.version !== version ||
    !Array.isArray(items) ||
    items.length > 64 ||
    !items.every(
      (e) =>
        e &&
        files[tool].includes(e.file) &&
        (e.version === null ||
          (safe(e.version) &&
            e.version.length <= 256 &&
            /^[\dVvXx!~^*|.,=<>+ -]+$/.test(e.version))),
    ) ||
    (requirements.state === "supported"
      ? !items.length ||
        items.some((e) => e.version === null) ||
        !["satisfied", "mismatch"].includes(result.verdict)
      : !["unspecified", "conflict", "unknown"].includes(requirements.state) ||
        result.verdict !== "unknown" ||
        (requirements.state === "unspecified" && items.length !== 0))
  )
    throw new Error("无效核对结果");
  return result;
}
