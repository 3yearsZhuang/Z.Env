import { useEffect, useRef, useState, type ClipboardEvent } from "react";
import { launchNames, type LaunchReceipt } from "../api/projectLaunch";
import {
  ObservationError,
  beginObservation,
  compareRuntime,
  currentCheck,
  observationLifetime,
  parseObservation,
  type Check,
  type Comparison,
  type Observation,
} from "../api/projectTargetRuntime";
import { Button } from "./ui/button";

function conclusion({ requirements, verdict }: Comparison) {
  switch (requirements.state) {
    case "unspecified":
      return "未找到版本声明，无法判断是否符合。";
    case "conflict":
      return "项目声明相互冲突，请先核对文件。";
    case "unknown":
      return "部分项目声明无法解析，请先核对文件。";
    case "supported":
      return verdict === "satisfied"
        ? "回传版本符合当前磁盘声明。"
        : "回传版本不符合当前磁盘声明，请核对目标窗口的工具路径。";
  }
}

function ObservationStep({ check, directory }: { check: Check; directory: string }) {
  const [copied, setCopied] = useState<"ok" | "failed">();
  const [error, setError] = useState("");
  const [phase, setPhase] = useState<"waiting" | "reading" | "expired" | "failed">("waiting");
  const [result, setResult] = useState<{ observation: Observation; comparison: Comparison }>();
  const active = useRef(true);
  const used = useRef(false);
  useEffect(() => {
    active.current = true;
    const timer = window.setTimeout(
      () => {
        active.current = false;
        setResult(undefined);
        setPhase("expired");
      },
      Math.max(0, check.issuedAt + observationLifetime - Date.now()),
    );
    return () => {
      active.current = false;
      window.clearTimeout(timer);
    };
  }, [check]);

  async function copy() {
    if (!active.current || !currentCheck(check)) return setPhase("expired");
    try {
      await navigator.clipboard.writeText(check.command);
      if (active.current) setCopied("ok");
    } catch {
      if (active.current) setCopied("failed");
    }
  }

  async function paste(event: ClipboardEvent<HTMLInputElement>) {
    event.preventDefault();
    if (used.current || !active.current) return;
    if (!currentCheck(check)) return setPhase("expired");
    let observation: Observation;
    try {
      observation = parseObservation(event.clipboardData.getData("text/plain"), check, directory);
    } catch (reason) {
      setError(reason instanceof ObservationError ? reason.message : "请重新粘贴本次命令输出。");
      return;
    }
    used.current = true;
    setPhase("reading");
    try {
      const comparison = await compareRuntime(directory, check.tool, observation.version);
      if (!active.current) return;
      if (!currentCheck(check)) return setPhase("expired");
      setResult({ observation, comparison });
    } catch {
      if (active.current) setPhase("failed");
    }
  }

  if (phase === "expired") return <p role="alert">这次核对已过期，请重新选择工具。</p>;
  if (phase === "failed")
    return <p role="alert">未能确认当前项目的声明，请检查目录与模块状态，再重新选择工具。</p>;
  if (result) {
    const { observation, comparison } = result;
    return (
      <div className="target-evidence" role="status">
        <b>{conclusion(comparison)}</b>
        <p>
          回传的工作目录与上方项目一致。版本：<code>{observation.version}</code>
        </p>
        <code dir="ltr">{observation.executable}</code>
        {comparison.requirements.declarations.map((item, index) => (
          <p key={index}>
            {item.file}：<code>{item.version ?? "无法解析"}</code>
          </p>
        ))}
        <p>仅对照核对时的磁盘声明，不验证项目依赖、绑定或后续改动。</p>
      </div>
    );
  }
  if (phase === "reading") return <p role="status">正在核对磁盘上的版本声明…</p>;
  return (
    <>
      <p>
        Z.Env 不会执行这条命令。请只在可信的目标窗口和项目根目录中运行。
        {check.tool === "node"
          ? "别名、版本管理器或 NODE_OPTIONS 可能加载额外代码。"
          : "别名或版本管理器可能触发初始化。这里只核对 python3 隔离模式下的解释器和版本。"}
      </p>
      <code className="target-command" dir="ltr">
        {check.command}
      </code>
      <Button size="sm" variant="outline" onClick={copy}>
        复制核对命令
      </Button>
      {copied && (
        <p role="status">{copied === "ok" ? "已复制" : "无法复制，请选中命令手动复制。"}</p>
      )}
      <p id="target-paste-note">
        两分钟内粘贴单行结果，自动比对版本。不要粘贴日志或密钥。只在当前窗口显示，关闭后清除。
      </p>
      <input
        aria-label="粘贴目标窗口单行结果"
        aria-describedby="target-paste-note"
        placeholder="在这里粘贴单行结果"
        autoComplete="off"
        spellCheck={false}
        value=""
        onChange={() => {}}
        onPaste={paste}
        onDrop={(event) => event.preventDefault()}
      />
      {error && <p role="alert">{error}</p>}
    </>
  );
}

/** 一次打开回执内的手动观测。更换工具、关闭或停止展示该回执都会销毁旧校验状态。 */
export default function ProjectTargetRuntime({ receipt }: { receipt: LaunchReceipt }) {
  const [check, setCheck] = useState<Check>();
  const terminal = receipt.target === "terminal";
  return (
    <section className="target-check" aria-label="目标窗口环境核对">
      <b>{terminal ? "终端" : launchNames[receipt.target] + " 集成终端"} · 手动核对</b>
      <p>
        粘贴结果可编辑，核对标记只用于区分本次请求，不能证明来自指定进程。
        {!terminal && "集成终端不代表编辑器扩展或调试器，后两者仍未核验。"}
      </p>
      <div className="target-actions">
        {(["node", "python"] as const).map((tool) => (
          <Button
            key={tool}
            size="sm"
            variant="outline"
            aria-pressed={check?.tool === tool}
            onClick={() => setCheck(beginObservation(tool))}
          >
            {check?.tool === tool ? "重新核对" : "核对"} {tool === "node" ? "Node.js" : "Python"}
          </Button>
        ))}
        {check && (
          <Button size="sm" variant="ghost" onClick={() => setCheck(undefined)}>
            清除核对
          </Button>
        )}
      </div>
      {check && (
        <ObservationStep key={check.nonce} check={check} directory={receipt.projectDirectory} />
      )}
    </section>
  );
}
