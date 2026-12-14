import { useEffect, useRef, useState } from "react";
import { X } from "lucide-react";
import { listTools, listRegistry } from "../api";
import { KNOWN_RUNTIMES } from "../data/catalog";
import { getLogs } from "../logger";
import { StateBlock } from "./ui/state-block";
import { Button } from "./ui/button";
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogTitle } from "./ui/dialog";
import "./EasterEgg.css";

function DonateImage({ src, name }: { src: string; name: string }) {
  const [failed, setFailed] = useState(false);
  return (
    <figure>
      {failed ? (
        <span role="status">{name}收款码加载失败</span>
      ) : (
        <img src={src} alt={`${name}收款码`} draggable={false} onError={() => setFailed(true)} />
      )}
      <figcaption>{name}</figcaption>
    </figure>
  );
}

function Coverage() {
  const [report, setReport] = useState<{ total: number; missing: string[] } | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let stopped = false;
    Promise.all([listRegistry(), listTools()])
      .then(([registry, installed]) => {
        if (stopped) return;
        const known = new Set([...KNOWN_RUNTIMES, ...installed.map((tool) => tool.name)]);
        setReport({ total: registry.length, missing: registry.filter((name) => !known.has(name)) });
      })
      .catch(() => {
        if (!stopped) setFailed(true);
      });
    return () => {
      stopped = true;
    };
  }, []);

  if (failed) return <p role="alert">无法读取 mise 清单，自检未完成。</p>;
  if (!report) return <p role="status">正在核对运行时…</p>;
  if (report.total === 0) return <p>mise 暂未返回可用的运行时。</p>;

  const { total, missing } = report;
  return (
    <>
      <p>
        已收录 {total - missing.length} / {total} 个 mise 运行时。
      </p>
      {missing.length > 0 && (
        <details>
          <summary>查看未覆盖的 {missing.length} 项</summary>
          <p>{missing.join("、")}</p>
        </details>
      )}
    </>
  );
}

function SessionLogs() {
  const [logs, setLogs] = useState(getLogs);

  useEffect(() => {
    const timer = setInterval(() => {
      const next = getLogs();
      setLogs((prev) => (next[next.length - 1] === prev[prev.length - 1] ? prev : next));
    }, 1000);
    return () => clearInterval(timer);
  }, []);

  if (logs.length === 0) return <StateBlock size="sm">暂无日志</StateBlock>;
  return (
    <ol className="diagnostics-logs" aria-label="本次会话日志" tabIndex={0}>
      {logs
        .slice()
        .reverse()
        .map(({ level, time, msg }, i) => (
          <li key={`${time}-${logs.length - i}`}>
            <time>{new Date(time).toLocaleTimeString("zh-CN", { hour12: false })}</time>
            <span data-level={level}>{level}</span>
            <span>{msg}</span>
          </li>
        ))}
    </ol>
  );
}

export default function EasterEgg({ onClose }: { onClose: () => void }) {
  const trigger = useRef<HTMLElement | null>(null);
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <DialogContent
        className="diagnostics-dialog"
        aria-modal="true"
        showClose={false}
        onOpenAutoFocus={(event) => {
          event.preventDefault();
          if (document.activeElement instanceof HTMLElement)
            trigger.current = document.activeElement;
          (event.target as HTMLElement).focus();
        }}
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          trigger.current?.focus();
        }}
      >
        <header>
          <div>
            <DialogTitle>彩蛋</DialogTitle>
            <DialogDescription>运行时自检与本次会话日志</DialogDescription>
          </div>
          <DialogClose asChild>
            <Button variant="ghost" size="icon-sm" aria-label="关闭彩蛋面板">
              <X size={16} aria-hidden="true" />
            </Button>
          </DialogClose>
        </header>
        <div className="diagnostics-body">
          <section>
            <h3>运行时覆盖</h3>
            <Coverage />
          </section>
          <section>
            <h3>会话日志</h3>
            <SessionLogs />
          </section>
          <section>
            <h3>打赏支持</h3>
            <div className="diagnostics-donate">
              <DonateImage name="微信" src="/donate/wechat.png" />
              <DonateImage name="支付宝" src="/donate/alipay.jpg" />
            </div>
          </section>
        </div>
      </DialogContent>
    </Dialog>
  );
}
