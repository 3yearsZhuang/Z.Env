import {
  Blocks,
  Boxes,
  FolderGit2,
  LayoutGrid,
  Menu,
  Palette,
  Settings2,
  Terminal,
} from "lucide-react";
import { useModules, visible } from "../lib/modules";
import type { Navigate } from "../lib/nav";
import { themes, type Theme } from "./Navigation";
import { Dialog, DialogContent, DialogTitle, DialogTrigger } from "./ui/dialog";
import { Switch } from "./ui/switch";
import "./OverviewNav.css";

const links = [
  ["dashboard", "概览", LayoutGrid],
  ["runtime", "环境", Terminal],
  ["projects", "项目", FolderGit2],
  ["ai", "AI 工作区", Blocks],
  ["docker", "容器", Boxes],
] as const;

interface Props {
  navigate: Navigate;
  theme: Theme;
  setTheme: (theme: Theme) => void;
  illustrated: boolean;
  setIllustrated: (on: boolean) => void;
  openMenu: () => void;
}

export default function OverviewNav({
  navigate,
  theme,
  setTheme,
  illustrated,
  setIllustrated,
  openMenu,
}: Props) {
  const { enabled } = useModules();
  return (
    <header className="overview-nav">
      <div className="overview-brand">
        <img
          className="zenv-icon"
          src="/zenv-icon.png"
          alt=""
          width={42}
          height={42}
          draggable={false}
        />
        <strong>Z.Env</strong>
      </div>
      <nav aria-label="常用页面">
        {links
          .filter(([tab]) => visible(tab, enabled))
          .map(([tab, label, Icon]) => (
            <button
              key={tab}
              onClick={() => navigate(tab)}
              aria-current={tab === "dashboard" ? "page" : undefined}
            >
              <Icon size={18} aria-hidden="true" />
              {label}
            </button>
          ))}
      </nav>
      <div className="overview-tools">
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
              <label htmlFor="zenv-artwork">
                背景插画
                <Switch id="zenv-artwork" checked={illustrated} onCheckedChange={setIllustrated} />
              </label>
            </div>
          </DialogContent>
        </Dialog>
        <button aria-label="设置" title="设置" onClick={() => navigate("settings")}>
          <Settings2 size={19} />
        </button>
        <button aria-label="打开导航" title="全部功能" aria-haspopup="dialog" onClick={openMenu}>
          <Menu size={19} />
        </button>
      </div>
    </header>
  );
}
