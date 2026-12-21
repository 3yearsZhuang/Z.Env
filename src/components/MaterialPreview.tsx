import { useState } from "react";
import { ChevronRight, Gauge, Layers, Moon, Search, Settings, Sun } from "lucide-react";
import { Badge } from "./ui/badge";
import { Button } from "./ui/button";
import { Input } from "./ui/input";
import { Notice } from "./ui/notice";
import { Panel, PanelTitle } from "./ui/panel";
import { Switch } from "./ui/switch";
import "./MaterialPreview.css";

type Mode = "light" | "dark";

const NAV = [
  { icon: Gauge, label: "系统概览" },
  { icon: Layers, label: "本机工具" },
  { icon: Settings, label: "设置" },
];

const TOOLS = [
  { name: "Node.js", meta: "mise · 22.23.3", pill: "已验证", tone: "success" as const },
  { name: "Python", meta: "Homebrew · 3.13.18", pill: "已验证", tone: "success" as const },
  { name: "pnpm", meta: "未安装", pill: "缺失", tone: "muted" as const },
];

/**
 * 玻璃材质预览（?preview=material，兼容旧的 ?preview=miuix）。
 * 复用正式界面的令牌与基础组件，只用于视觉验收，不接任何后端命令。
 */
export default function MaterialPreview() {
  const [mode, setMode] = useState<Mode>(() =>
    new URLSearchParams(window.location.search).get("mode") === "dark" ? "dark" : "light",
  );
  const [nav, setNav] = useState(0);
  const [toggle, setToggle] = useState(true);

  return (
    <div className={`material ${mode === "dark" ? "dark" : ""}`}>
      <div className="material-frame">
        <aside className="material-sidebar">
          <div className="material-brand">
            <img
              className="zenv-icon"
              src="/zenv-icon.png"
              alt=""
              width={36}
              height={36}
              draggable={false}
            />
            <span className="material-brand-text">
              <strong>Z.Env</strong>
              <small>环境管理</small>
            </span>
          </div>
          <nav className="material-nav" aria-label="预览导航">
            {NAV.map(({ icon: Icon, label }, index) => (
              <button
                key={label}
                type="button"
                className={`material-nav-item ${nav === index ? "active" : ""}`}
                aria-current={nav === index ? "page" : undefined}
                onClick={() => setNav(index)}
              >
                <Icon size={18} aria-hidden="true" />
                <span>{label}</span>
              </button>
            ))}
          </nav>
          <div className="material-sidebar-foot">
            <button
              type="button"
              className="material-theme"
              onClick={() => setMode(mode === "light" ? "dark" : "light")}
            >
              {mode === "light" ? (
                <Moon size={16} aria-hidden="true" />
              ) : (
                <Sun size={16} aria-hidden="true" />
              )}
              <span>{mode === "light" ? "深色模式" : "浅色模式"}</span>
            </button>
            <small>v0.7.6 · 玻璃卡片材质</small>
          </div>
        </aside>

        <main className="material-content">
          <header className="material-head">
            <div>
              <h1>系统概览</h1>
              <p>玻璃卡片材质预览 · 玻璃底、斜向高光、细亮描边与柔光</p>
            </div>
            <Button>重新扫描</Button>
          </header>

          <section className="material-hero">
            <div className="material-hero-main">
              <span className="material-hero-label">当前环境</span>
              <strong className="material-hero-value">Node 22.23.3</strong>
              <span className="material-hero-meta">mise · 已验证 · arm64</span>
            </div>
            <div className="material-hero-ring" aria-label="健康度 92">
              <span>92</span>
              <small>健康度</small>
            </div>
          </section>

          <Panel spacing="none" className="material-card">
            <div className="material-card-title">
              <PanelTitle>本机工具</PanelTitle>
              <Button variant="ghost" size="xs">
                全部
                <ChevronRight size={14} aria-hidden="true" />
              </Button>
            </div>
            {TOOLS.map((row) => (
              <div className="material-row" key={row.name}>
                <span className="material-row-icon" aria-hidden="true">
                  {row.name.slice(0, 1)}
                </span>
                <span className="material-row-text">
                  <strong>{row.name}</strong>
                  <small>{row.meta}</small>
                </span>
                <Badge variant={row.tone === "muted" ? "muted" : row.tone}>{row.pill}</Badge>
              </div>
            ))}
          </Panel>

          <div className="material-grid">
            <Panel spacing="none" className="material-card">
              <div className="material-card-title">
                <PanelTitle>表单与控件</PanelTitle>
              </div>
              <label className="material-field">
                <span>搜索工具</span>
                <div className="material-search">
                  <Search size={15} aria-hidden="true" />
                  <Input placeholder="例如 node、python" aria-label="搜索工具样例" />
                </div>
              </label>
              <label className="material-field">
                <span>安装通道</span>
                <select className="material-select" defaultValue="mise">
                  <option value="mise">mise</option>
                  <option value="brew">Homebrew</option>
                  <option value="nvm">nvm</option>
                </select>
              </label>
              <div className="material-switch-row">
                <span>
                  <strong id="material-follow-label">跟随系统主题</strong>
                  <small>自动切换浅色与深色</small>
                </span>
                <Switch
                  aria-labelledby="material-follow-label"
                  checked={toggle}
                  onCheckedChange={setToggle}
                />
              </div>
            </Panel>

            <Panel spacing="none" className="material-card">
              <div className="material-card-title">
                <PanelTitle>状态</PanelTitle>
              </div>
              <div className="material-notices">
                <Notice tone="success" className="material-banner">
                  清单读取完成，覆盖 5 个来源
                </Notice>
                <Notice tone="warn" className="material-banner">
                  pyenv 未安装，仅展示 PATH 证据
                </Notice>
                <Notice tone="error" className="material-banner">
                  1 个绑定冲突，需人工处理
                </Notice>
              </div>
            </Panel>
          </div>

          <Panel spacing="none" className="material-card">
            <div className="material-card-title">
              <PanelTitle>操作与标签</PanelTitle>
            </div>
            <div className="material-actions">
              <Button>执行安装</Button>
              <Button variant="secondary">预览计划</Button>
              <Button variant="outline">检查更新</Button>
              <Button variant="ghost">稍后</Button>
              <Button variant="danger">卸载</Button>
              <Button disabled>不可用</Button>
            </div>
            <div className="material-chips">
              <Badge>mise</Badge>
              <Badge variant="secondary">Homebrew</Badge>
              <Badge variant="muted">pyenv</Badge>
              <Badge variant="outline">nvm</Badge>
            </div>
          </Panel>
        </main>
      </div>
    </div>
  );
}
