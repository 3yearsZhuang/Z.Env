import { useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { ChevronDown, ChevronUp, GripVertical } from "lucide-react";
import { Button } from "./ui/button";

const legacyKey = "zenv:overview-layout:v1";
const key = "zenv:overview-layout:v2";
const names = {
  device: "设备与采样",
  cores: "逻辑 CPU",
  memoryDial: "内存仪表",
  cpu: "CPU 用量",
  memory: "内存用量",
  disk: "磁盘容量",
  network: "网络速率",
  workbench: "工作台",
};
type Id = keyof typeof names;
const ids = Object.keys(names) as Id[];
const sizes = { compact: "紧凑", standard: "半宽", wide: "整行" };
type Size = keyof typeof sizes;
type Card = { id: Id; visible: boolean; size: Size };
const required = (id: Id) => id === "device" || id === "workbench";
const defaults = (): Card[] =>
  ids.map((id) => ({
    id,
    visible: true,
    size: id === "workbench" ? "wide" : id === "device" ? "standard" : "compact",
  }));
function layout(raw: string | null): Card[] | null {
  if (!raw || raw.length > 4096) return null;
  try {
    const value = JSON.parse(raw);
    if (
      !value ||
      Object.keys(value).length !== 2 ||
      value.schemaVersion !== 1 ||
      !Array.isArray(value.cards) ||
      value.cards.length > ids.length
    )
      return null;
    const seen = new Set<Id>();
    const cards: Card[] = [];
    for (const card of value.cards) {
      if (
        !card ||
        Object.keys(card).length !== 3 ||
        !ids.includes(card.id) ||
        seen.has(card.id) ||
        typeof card.visible !== "boolean" ||
        !Object.prototype.hasOwnProperty.call(sizes, card.size) ||
        (required(card.id) && (!card.visible || card.size === "compact"))
      )
        return null;
      seen.add(card.id);
      cards.push({ id: card.id, visible: card.visible, size: card.size });
    }
    return [...cards, ...defaults().filter((card) => !seen.has(card.id))];
  } catch {
    return null;
  }
}
type Stored = { current: string | null; legacy: string | null };
function read(): Stored {
  try {
    return { current: localStorage.getItem(key), legacy: localStorage.getItem(legacyKey) };
  } catch {
    return { current: null, legacy: null };
  }
}
function storedLayout({ current, legacy }: Stored): Card[] | null {
  if (current && current.length <= 4096) {
    try {
      const value = JSON.parse(current);
      if (value?.schemaVersion === 2 && value.mode === "grouped" && Object.keys(value).length === 2)
        return null;
      if (value?.schemaVersion === 2 && value.mode === "cards" && Object.keys(value).length === 3) {
        const checked = layout(JSON.stringify({ schemaVersion: 1, cards: value.cards }));
        if (checked) return checked;
      }
    } catch {
      /* independently validated legacy fallback */
    }
  }
  return layout(legacy);
}
type Draft = { original: Stored; cards: Card[] | null; token: object };
export default function DashboardLayout({
  active,
  cards,
  grouped,
}: {
  active: boolean;
  cards: Record<Id, ReactNode>;
  grouped: (controls: ReactNode, editing: boolean) => ReactNode;
}) {
  const [saved, setSaved] = useState(() => storedLayout(read()));
  const [draft, setDraft] = useState<Draft>();
  const live = useRef<Draft | undefined>(undefined);
  const drag = useRef<Id | undefined>(undefined);
  const edit = useRef<HTMLButtonElement>(null);
  const save = useRef<HTMLButtonElement>(null);
  const [message, setMessage] = useState("");
  useLayoutEffect(() => {
    if (active) setSaved(storedLayout(read()));
    else {
      live.current = undefined;
      drag.current = undefined;
      setDraft(undefined);
    }
  }, [active]);
  useLayoutEffect(() => {
    if (draft) save.current?.focus();
  }, [draft?.token]);
  const writing = active ? draft : undefined;
  const shown = writing ? writing.cards : saved;
  function change(next: Draft) {
    live.current = next;
    setDraft(next);
  }
  function guarded(revise: (rows: Card[]) => Card[]) {
    const now = live.current;
    if (!active || !writing || now?.token !== writing.token || !now.cards) return;
    change({ ...now, cards: revise(now.cards) });
  }
  function place(from: Id, to: Id, after = false) {
    if (from === to) return;
    guarded((rows) => {
      const item = rows.find((row) => row.id === from);
      if (!item) return rows;
      const next = rows.filter((row) => row.id !== from);
      const i = next.findIndex((row) => row.id === to);
      if (i < 0) return rows;
      next.splice(i + Number(after), 0, item);
      return next;
    });
  }
  function close() {
    live.current = undefined;
    drag.current = undefined;
    setDraft(undefined);
    requestAnimationFrame(() => edit.current?.focus());
  }
  function finish() {
    const now = live.current;
    if (!active || !writing || now?.token !== writing.token) return;
    try {
      if (
        localStorage.getItem(key) !== now.original.current ||
        localStorage.getItem(legacyKey) !== now.original.legacy
      ) {
        setMessage("布局已在另一窗口更改，请取消后重新进入编辑。");
        return;
      }
      localStorage.setItem(
        key,
        JSON.stringify(
          now.cards
            ? { schemaVersion: 2, mode: "cards", cards: now.cards }
            : { schemaVersion: 2, mode: "grouped" },
        ),
      );
    } catch {
      setMessage("无法保存布局，请重试或取消。");
      return;
    }
    setSaved(now.cards);
    close();
    setMessage("布局已保存到本机。");
  }
  const visible = shown?.filter((card) => card.visible);
  const controls = active && (
    <div className="restored-layout-toolbar" role="group" aria-label="概览布局">
      {writing ? (
        <>
          <Button ref={save} size="sm" onClick={finish}>
            保存布局
          </Button>
          <Button
            size="sm"
            variant="outline"
            onClick={() => {
              if (live.current?.token !== writing.token) return;
              setSaved(storedLayout(read()));
              close();
              setMessage("已取消布局调整。");
            }}
          >
            取消调整
          </Button>
          <Button
            size="sm"
            variant="ghost"
            onClick={() => {
              const now = live.current;
              if (now?.token === writing.token) change({ ...now, cards: null });
            }}
          >
            恢复默认
          </Button>
          {!writing.cards && (
            <Button
              size="sm"
              variant="outline"
              onClick={() => {
                const now = live.current;
                if (now?.token === writing.token) change({ ...now, cards: defaults() });
              }}
            >
              改用独立卡片
            </Button>
          )}
        </>
      ) : (
        <Button
          ref={edit}
          size="sm"
          variant="outline"
          onClick={() => {
            if (!active || live.current) return;
            const original = read();
            const cards = storedLayout(original);
            setSaved(cards);
            setMessage("");
            change({ original, cards, token: {} });
          }}
        >
          编辑布局
        </Button>
      )}
      {message && <span role="status">{message}</span>}
    </div>
  );
  return (
    <>
      {visible && controls}
      {!visible ? (
        grouped(controls, !!writing)
      ) : (
        <div className="restored-custom-grid">
          {visible.map((card, index) => {
            const name = names[card.id];
            const update = (part: Partial<Card>) =>
              guarded((rows) =>
                rows.map((row) => (row.id === card.id ? { ...row, ...part } : row)),
              );
            return (
              <div
                key={card.id}
                className="restored-dashboard-card"
                data-width={card.size}
                onDragOver={(event) => {
                  if (writing && drag.current) event.preventDefault();
                }}
                onDrop={(event) => {
                  const from = drag.current;
                  if (!from || !writing) return;
                  event.preventDefault();
                  drag.current = undefined;
                  const bounds = event.currentTarget.getBoundingClientRect();
                  place(from, card.id, event.clientY > bounds.top + bounds.height / 2);
                }}
              >
                {writing && (
                  <div className="restored-card-controls">
                    <span
                      draggable
                      aria-label={`拖动 ${name}`}
                      onDragStart={(e) => {
                        if (live.current?.token !== writing.token) {
                          e.preventDefault();
                          return;
                        }
                        drag.current = card.id;
                        e.dataTransfer.effectAllowed = "move";
                        e.dataTransfer.setData("application/x-zenv-overview-card", card.id);
                      }}
                      onDragEnd={() => {
                        drag.current = undefined;
                      }}
                    >
                      <GripVertical size={15} aria-hidden="true" />
                      {name}
                    </span>
                    <button
                      type="button"
                      disabled={index === 0}
                      aria-label={`前移 ${name}`}
                      onClick={() => place(card.id, visible[index - 1].id)}
                    >
                      <ChevronUp size={15} aria-hidden="true" />
                    </button>
                    <button
                      type="button"
                      disabled={index === visible.length - 1}
                      aria-label={`后移 ${name}`}
                      onClick={() => place(card.id, visible[index + 1].id, true)}
                    >
                      <ChevronDown size={15} aria-hidden="true" />
                    </button>
                    <select
                      aria-label={`${name}宽度`}
                      value={card.size}
                      onChange={(e) => update({ size: e.currentTarget.value as Size })}
                    >
                      {(Object.keys(sizes) as Size[])
                        .filter((size) => size !== "compact" || !required(card.id))
                        .map((size) => (
                          <option key={size} value={size}>
                            {sizes[size]}
                          </option>
                        ))}
                    </select>
                    {!required(card.id) && (
                      <button
                        type="button"
                        aria-label={`隐藏 ${name}`}
                        onClick={() => update({ visible: false })}
                      >
                        隐藏
                      </button>
                    )}
                  </div>
                )}
                <div inert={!!writing}>{cards[card.id]}</div>
              </div>
            );
          })}
        </div>
      )}
      {writing?.cards?.some((card) => !card.visible) && (
        <div className="restored-layout-toolbar">
          {writing.cards
            .filter((card) => !card.visible)
            .map((card) => (
              <Button
                key={card.id}
                size="sm"
                variant="outline"
                onClick={() =>
                  guarded((rows) =>
                    rows.map((row) => (row.id === card.id ? { ...row, visible: true } : row)),
                  )
                }
              >
                恢复 {names[card.id]}
              </Button>
            ))}
        </div>
      )}
    </>
  );
}
