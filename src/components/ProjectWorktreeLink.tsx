import { useLayoutEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { Button } from "./ui/button";

type Visit = { id: string; start: number; mono: number; pending: boolean; ready: boolean };
const ttl = 90_000;
export default function ProjectWorktreeLink() {
  const mounted = useRef(false);
  const attempt = useRef<Visit | undefined>(undefined);
  const timer = useRef<number | undefined>(undefined);
  const frame = {};
  const rendered = useRef<object | undefined>(undefined);
  useLayoutEffect(() => {
    rendered.current = frame;
    return () => {
      rendered.current = undefined;
    };
  });
  const [stage, setStage] = useState<"idle" | "picking" | "ready" | "verified" | "unknown">("idle");
  function retire() {
    const old = attempt.current;
    attempt.current = undefined;
    window.clearTimeout(timer.current);
    if (old)
      void invoke("project_worktree_link", { intent: { kind: "cancel", id: old.id } }).catch(
        () => {},
      );
  }
  useLayoutEffect(() => {
    mounted.current = true;
    const hidden = () => {
      if (document.hidden) {
        retire();
        setStage("idle");
      }
    };
    document.addEventListener("visibilitychange", hidden);
    return () => {
      mounted.current = false;
      retire();
      document.removeEventListener("visibilitychange", hidden);
    };
  }, []);
  async function pick(kind: "main" | "linked", expected?: Visit) {
    if (
      !mounted.current ||
      rendered.current !== frame ||
      document.hidden ||
      attempt.current?.pending
    )
      return;
    let item: Visit;
    if (kind === "main") {
      if (expected || attempt.current) return;
      item = {
        id: crypto.randomUUID(),
        start: Date.now(),
        mono: performance.now(),
        pending: false,
        ready: false,
      };
      attempt.current = item;
      timer.current = window.setTimeout(() => {
        if (attempt.current !== item) return;
        retire();
        setStage("idle");
      }, ttl);
    } else {
      if (!expected || attempt.current !== expected || !expected.ready) return;
      item = expected;
      item.ready = false;
    }
    const current = () =>
      mounted.current &&
      attempt.current === item &&
      !document.hidden &&
      [Date.now() - item.start, performance.now() - item.mono].every(
        (age) => age >= 0 && age < ttl,
      );
    if (!current()) {
      retire();
      setStage("idle");
      return;
    }
    item.pending = true;
    setStage("picking");
    try {
      const value = await invoke<unknown>("project_worktree_link", {
        intent: { kind, id: item.id },
      });
      if (!current()) return;
      if (kind === "main" && value === "mainSelected") {
        item.ready = true;
        setStage("ready");
      } else {
        retire();
        setStage(
          value === null
            ? "idle"
            : kind === "linked" && value === "linkedMetadata"
              ? "verified"
              : "unknown",
        );
      }
    } catch {
      if (current()) {
        retire();
        setStage("unknown");
      }
    } finally {
      if (attempt.current === item) item.pending = false;
    }
  }
  const expected = attempt.current;
  return (
    <section aria-label="Git worktree 关联复核">
      <p>分别选择主仓库和链接目录。只核对本地 Git 链接元数据，不核对 HEAD、资源隔离或会话归属。</p>
      <Button
        size="sm"
        variant="outline"
        disabled={stage === "picking" || stage === "ready"}
        onClick={() => void pick("main")}
      >
        选择主仓库目录
      </Button>
      {stage === "ready" && (
        <Button size="sm" variant="outline" onClick={() => void pick("linked", expected)}>
          选择链接目录
        </Button>
      )}
      {(stage === "ready" || stage === "picking") && (
        <Button
          size="sm"
          variant="ghost"
          onClick={() => {
            if (rendered.current !== frame || attempt.current !== expected) return;
            retire();
            setStage("idle");
          }}
        >
          取消关联复核
        </Button>
      )}
      {stage === "verified" && <p role="status">已核对这两个目录的 Git worktree 链接元数据。</p>}
      {stage === "unknown" && <p role="status">无法确认所选目录的受支持链接关系。</p>}
    </section>
  );
}
