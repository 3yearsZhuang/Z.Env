import { Boxes, FolderGit2, LayoutGrid, Palette, Search, Settings2, Terminal } from "lucide-react";
import type { MouseEvent } from "react";
import type { Appearance } from "../lib/appearance";
import { clockLabel, setClockCollapsed, useClock, useClockCollapsed } from "../lib/clock";
import { Button } from "./ui/button";
import { useModules, visible } from "../lib/modules";
import { isToolPane, quickJumpKey, type Navigate, type Tab } from "../lib/nav";
import { themes, type Theme } from "./Navigation";
import { Dialog, DialogContent, DialogTitle, DialogTrigger } from "./ui/dialog";
import { Switch } from "./ui/switch";
import TaskPanel from "./TaskPanel";
import "./OverviewNav.css";
import "./AppearanceControls.css";

const links = [
  ["dashboard", "概览", LayoutGrid],
  ["runtime", "环境", Terminal],
  ["projects", "项目", FolderGit2],
  ["docker", "容器", Boxes],
] as const;

interface Props {
  current: Tab;
  navigate: Navigate;
  theme: Theme;
  appearance: Appearance;
  setTheme: (theme: Theme) => void;
  illustrated: boolean;
  setIllustrated: (on: boolean) => void;
  menuOpen: boolean;
  openMenu: (trigger: HTMLButtonElement) => void;
  openSearch?: (event: MouseEvent<HTMLButtonElement>) => void;
}

export default function OverviewNav({
  current,
  navigate,
  theme,
  appearance,
  setTheme,
  illustrated,
  setIllustrated,
  menuOpen,
  openMenu,
  openSearch,
}: Props) {
  const { enabled } = useModules();
  const collapsed = useClockCollapsed();
  const now = useClock();
  const keyHint = quickJumpKey();
  function selection(tab: Tab) {
    if (current === tab) return "page";
    if (
      (tab === "runtime" && isToolPane(current)) ||
      (tab === "docker" && current === "containers")
    )
      return "location";
    return undefined;
  }
  return (
    <header className="overview-nav">
      <div className="overview-brand">
        <button
          aria-label="打开导航"
          title="打开导航（⌘ / Ctrl + B）"
          aria-haspopup="dialog"
          aria-keyshortcuts="Control+B Meta+B"
          aria-expanded={menuOpen}
          onClick={(event) => openMenu(event.currentTarget)}
        >
          <img
            className="zenv-icon"
            src="/zenv-icon.png"
            alt=""
            width={42}
            height={42}
            draggable={false}
          />
        </button>
        <strong>Z.Env</strong>
        {collapsed && (
          <>
            <button
              type="button"
              className="brand-clock"
              aria-label="展开时钟"
              title="展开时钟"
              aria-expanded={false}
              onClick={() => setClockCollapsed(false)}
            >
              <time dateTime={now.toISOString()}>{clockLabel(now)}</time>
            </button>
            {openSearch && (
              <button
                type="button"
                className="brand-search"
                title={"快速跳转（" + keyHint + "）"}
                aria-label="快速跳转"
                aria-keyshortcuts="Control+K Meta+K"
                onClick={openSearch}
              >
                <Search size={15} aria-hidden="true" />
                <span aria-hidden="true">搜索</span>
                <kbd aria-hidden="true">{keyHint}</kbd>
              </button>
            )}
          </>
        )}
      </div>
      <nav aria-label="常用页面">
        {links
          .filter(([tab]) => visible(tab, enabled))
          .map(([tab, label, Icon]) => (
            <button key={tab} onClick={() => navigate(tab)} aria-current={selection(tab)}>
              <Icon size={18} aria-hidden="true" />
              {label}
            </button>
          ))}
      </nav>
      <div className="overview-tools">
        <TaskPanel />
        <Dialog>
          <DialogTrigger title="外观" aria-label="外观">
            <Palette size={19} />
          </DialogTrigger>
          <DialogContent className="appearance-dialog" aria-describedby={undefined}>
            <div className="dialog-head">
              <DialogTitle>外观</DialogTitle>
            </div>
            <div className="dialog-body">
              <div className="theme-choices" role="group" aria-label="主题">
                {themes.map(({ id, label, icon: Icon }) => (
                  <button key={id} onClick={() => setTheme(id)} aria-pressed={theme === id}>
                    <Icon size={15} />
                    {label}
                  </button>
                ))}
              </div>
              <fieldset className="appearance-section">
                <legend>背景</legend>
                <label htmlFor="zenv-artwork">
                  显示背景图片
                  <Switch
                    id="zenv-artwork"
                    checked={illustrated}
                    onCheckedChange={setIllustrated}
                  />
                </label>
                <label className="appearance-file">
                  <span>选择背景图片</span>
                  <input
                    type="file"
                    accept="image/png,image/jpeg,image/webp,.png,.jpg,.jpeg,.webp"
                    disabled={appearance.wallpaperBusy}
                    onChange={async (event) => {
                      const file = event.currentTarget.files?.[0];
                      event.currentTarget.value = "";
                      if (file && (await appearance.changeWallpaper(file))) setIllustrated(true);
                    }}
                  />
                </label>
                <div className="appearance-status">
                  <span role="status">
                    {appearance.wallpaperBusy
                      ? "正在处理背景…"
                      : appearance.customImage
                        ? "已使用自定义图片"
                        : "使用默认插画"}
                  </span>
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    disabled={appearance.wallpaperBusy || !appearance.customImage}
                    onClick={() => void appearance.changeWallpaper(null)}
                  >
                    恢复默认背景
                  </Button>
                </div>
              </fieldset>
              <fieldset className="appearance-section">
                <legend>主题配色</legend>
                {(["primary", "accent"] as const).map((key) => {
                  const label = key === "primary" ? "主色" : "强调色";
                  return (
                    <div className="appearance-color" key={key}>
                      <label>
                        <span>{label}</span>
                        <input
                          type="color"
                          value={
                            appearance.palette[key] ?? (key === "primary" ? "#6546ce" : "#9368c5")
                          }
                          onChange={(event) =>
                            appearance.changeColor(key, event.currentTarget.value)
                          }
                        />
                      </label>
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        disabled={!appearance.palette[key]}
                        onClick={() => appearance.changeColor(key, null)}
                      >
                        恢复默认{label}
                      </Button>
                    </div>
                  );
                })}
              </fieldset>
              {appearance.error && (
                <p className="appearance-error" role="alert">
                  {appearance.error}
                </p>
              )}
            </div>
          </DialogContent>
        </Dialog>
        <button
          aria-label="设置"
          title="设置"
          aria-current={selection("settings")}
          onClick={() => navigate("settings")}
        >
          <Settings2 size={19} />
        </button>
      </div>
    </header>
  );
}
