# 去 AI 味 UI Skill（`de-ai-ui`）

> 出品：**吴哲轩Chris**

![去 AI 味 UI 改造前后对比](./assets/before-after.png)

一套将 AI 生成的粗糙、塑料感 UI 快速打磨至生产级质感的四步工作流 Skill：
**01 统一间距 → 02 视觉降噪 → 03 图标图表 → 04 字体文案**。

- 支持 **前端代码（React / Vue / HTML / Tailwind / CSS）** 与 **Figma 设计稿（配合 Figma MCP）**
- **不锁死深浅主题**，仅约束「中性底色阶梯 + 单主色比例」
- 同时适配 **中英文 Web / SaaS / Dashboard**

---

## 目录说明

```text
de-ai-ui/
├── SKILL.md                      # Agent Skill 核心主文件（Antigravity / Claude Code / Cursor / Codex 通用）
├── PROMPT_通用精简版.md            # 给任意 AI 网页端/对话工具直接复制粘贴的精简 Prompt
├── README.md                     # 本使用说明
├── LICENSE                       # MIT 开源协议
├── assets/
│   └── before-after.png          # 改造前后效果对比图
└── references/                   # 按需加载的细则参考库
    ├── design-tokens.md          # 间距、圆角、中性灰阶、单主色与中英字体/等宽数字规范
    ├── icons-and-charts.md       # 0-Emoji 线性图标与图表精细化参数
    ├── copy-purification.md      # 中英文 AI 腔废话黑名单与真实业务文案替换对照表
    └── figma-execution.md        # 配合 Figma MCP 修改设计稿的实操步骤映射
```

---

## 安装与使用方式

### 1. Antigravity / Claude Code / Cursor / Codex（作为 Skill 使用）

将整个 `de-ai-ui` 文件夹放到对应工具的 Skills 目录即可自动识别：

- **项目级（仅当前项目生效）**：放到项目根目录 `.agents/skills/de-ai-ui/`（或 `.claude/skills/de-ai-ui/`）
- **全局级（所有项目生效）**：
  - Antigravity：`~/.gemini/config/skills/de-ai-ui/`
  - Claude Code：`~/.claude/skills/de-ai-ui/`
  - Codex：`~/.agents/skills/de-ai-ui/`

安装后，直接对 AI 说：
- 「用 `de-ai-ui` 帮我优化这个页面的 UI 质感，去掉 AI 味」
- 「按去 AI 味规范修改这个 Figma 画板」
- 「帮我生成一个深色/浅色 SaaS 看板，严格遵循 `de-ai-ui`」

### 2. ChatGPT / v0 / Lovable / 网页版 AI（直接复制 Prompt）

直接打开 [PROMPT_通用精简版.md](./PROMPT_通用精简版.md)，复制「版本 A（优化已有页面）」或「版本 B（从零生成）」粘贴到对话框即可。

---

<sub>由 **吴哲轩Chris** 原创整理与分享 · 欢迎交流反馈</sub>
