import { useLayoutEffect, useMemo, useRef, useState } from "react";
import { Button } from "./ui/button";

const inputLimit = 256 * 1024;
const displayLimit = 8192;
const linesLimit = 120;

function changedRange(before: string, after: string) {
  if (before.length > inputLimit || after.length > inputLimit) return;
  const old = before ? before.split("\n") : [];
  const next = after ? after.split("\n") : [];
  let prefix = 0;
  while (prefix < old.length && prefix < next.length && old[prefix] === next[prefix]) prefix++;
  let tail = 0;
  while (
    tail < old.length - prefix &&
    tail < next.length - prefix &&
    old[old.length - 1 - tail] === next[next.length - 1 - tail]
  )
    tail++;
  return { old, next, prefix, tail };
}

function excerpt(rows: string[], prefix: number, tail: number) {
  const count = rows.length - prefix - tail;
  let body = "";
  let shown = 0;
  for (; shown < Math.min(count, linesLimit); shown++) {
    const row = rows[prefix + shown];
    if (body.length + row.length + 12 > displayLimit) break;
    body += `${prefix + shown + 1}  ${row}\n`;
  }
  return { body, truncated: shown < count };
}

export default function ProjectDraftReview({
  target,
  original,
  draft,
}: {
  target: string;
  original: string | null;
  draft: string;
}) {
  const frame = useMemo(() => ({ target, original, draft }), [target, original, draft]);
  const current = useRef<typeof frame | undefined>(undefined);
  const open = useRef<object | undefined>(undefined);
  const [review, setReview] = useState<{ frame: typeof frame; id: object; revealed: boolean }>();
  useLayoutEffect(() => {
    current.current = frame;
    return () => {
      current.current = undefined;
      open.current = undefined;
    };
  }, [frame]);
  const active = review?.frame === frame ? review : undefined;
  const range = useMemo(
    () => (active ? changedRange(active.frame.original ?? "", active.frame.draft) : undefined),
    [active],
  );
  return (
    <section className="project-draft-review" aria-label="草稿变更复核">
      {!active ? (
        <Button
          size="sm"
          variant="outline"
          onClick={() => {
            if (current.current !== frame || open.current) return;
            const id = {};
            open.current = id;
            setReview({ frame, id, revealed: false });
          }}
        >
          复核草稿变更
        </Button>
      ) : (
        <>
          <p>比较上次载入的配置与本页未保存的草稿，不重新读取磁盘，也不代表当前文件内容。</p>
          {range ? (
            <p role="status">
              第 {range.prefix + 1} 行起的差异区段：原稿{" "}
              {range.old.length - range.prefix - range.tail} 行， 草稿{" "}
              {range.next.length - range.prefix - range.tail} 行。区段内可能包括未修改的行。
            </p>
          ) : (
            <p role="status">配置超过本地预览上限，请直接查看编辑器。</p>
          )}
          <div className="project-secondary-actions">
            {range && (
              <Button
                size="sm"
                variant="outline"
                aria-pressed={active.revealed}
                onClick={() => {
                  if (current.current !== frame || open.current !== active.id) return;
                  setReview((previous) =>
                    previous === active ? { ...active, revealed: !active.revealed } : previous,
                  );
                }}
              >
                {active.revealed ? "隐藏配置文本" : "显示配置文本（可能含敏感值）"}
              </Button>
            )}
            <Button
              size="sm"
              variant="ghost"
              onClick={() => {
                if (current.current !== frame || open.current !== active.id) return;
                open.current = undefined;
                setReview(undefined);
              }}
            >
              关闭草稿复核
            </Button>
          </div>
          {active.revealed && range && (
            <div className="project-draft-review-columns">
              {(
                [
                  ["上次载入", range.old],
                  ["当前草稿", range.next],
                ] as const
              ).map(([title, rows]) => {
                const output = excerpt(rows, range.prefix, range.tail);
                return (
                  <section key={title} aria-label={title}>
                    <h3>{title}</h3>
                    {output.body ? <pre>{output.body}</pre> : <p>此侧没有可显示的行。</p>}
                    {output.truncated && <p>区段只显示预览上限以内的内容。</p>}
                  </section>
                );
              })}
            </div>
          )}
        </>
      )}
    </section>
  );
}
