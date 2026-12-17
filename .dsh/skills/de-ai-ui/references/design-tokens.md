# Design Tokens 参考细则（间距 / 中性色阶 / 圆角 / 字体）

> 出品：**吴哲轩Chris**｜本文件供 `de-ai-ui` 按需读取。遵循「不锁死深浅主题，只约束中性灰阶 + 单主色比例」原则。

---

## 1. 8px 空间栅格与间距层级

| 层级 | 推荐数值 | Tailwind 对应 | 使用说明 |
| :--- | :--- | :--- | :--- |
| 页面外边距（Outer Padding） | `20px` / `24px` / `32px` | `p-5` / `p-6` / `p-8` | 桌面端画布四周统一留白，四边保持对称或上下一致、左右一致 |
| 主模块间距（Section / Card Gutter） | `16px` / `20px` | `gap-4` / `gap-5` | 主卡片之间横纵向统一，禁止横向 `26px`、纵向 `14px` 这类随手拍数值 |
| 卡片内边距（Card Padding） | `16px` / `20px` / `24px` | `p-4` / `p-5` / `p-6` | 同级别卡片内边距必须完全一致 |
| 紧凑分组间距（Tight Stack） | `8px` / `12px` | `gap-2` / `gap-3` | 右侧 KPI 指标叠排、列表行距、标题与副标题间距 |
| 微距（Micro Inline） | `4px` / `6px` | `gap-1` / `gap-1.5` | 仅限图标与紧邻文字、数字与涨跌箭头之间 |

**对称列宽铁律**：
- 多列卡片一律用等分轨道（`grid-cols-2`、`grid-cols-3`、`grid-cols-12`），避免手动硬编码不对称像素宽度。

---

## 2. 中性色阶与 90 / 8 / 2 单主色原则

**先继承项目原有的深色或浅色主题极性，严禁未经要求强行反转深浅。** 改造核心是「去色偏 + 拉明度差 + 控主色面积」。

### 表面中性灰阶参考（去蓝紫荧光 / 去廉价渐变）

| 表面层级 | 深色极性参考（纯中性炭黑） | 浅色极性参考（纯中性雾白） | 作用 |
| :--- | :--- | :--- | :--- |
| L0 画布底色（Canvas） | `#0A0A0A` ~ `#0F0F10` | `#F5F5F7` ~ `#F7F7F8` | 页面最底层背景，严禁蓝紫/青色渐变发光底 |
| L1 卡片表面（Surface） | `#141415` ~ `#1B1B1D` | `#FFFFFF` | 核心模块容器，靠与 L0 的明度差立住层级 |
| L2 悬浮/高亮行（Elevated） | `#222225` ~ `#262629` | `#EFEFF1` ~ `#F2F2F5` | 选中列表行、输入框、Tooltip、次级按钮 |
| 极弱分割线（仅必要时） | `rgba(255,255,255, 0.06)` | `rgba(15,23,42, 0.07)` | 默认 `0px` 无描边；浅色白底或表格分隔最多用此极弱线 |
| 主文字 / 次文字 / 辅助文字 | `#FAFAFA` / `#A1A1AA` / `#71717A` | `#111827` / `#4B5563` / `#8E95A2` | 拉开阅读主次，禁止次级文字过亮抢主数字风头 |

### 单主色与语义色控制

- **产品主色（1 个）**：沿用品牌既有主色（如 `#7C65FF` 或 `#2E63FF`），全屏仅用于**当前激活态、主 CTA、进度条与核心数据系列**，总视觉面积控制在 `≤ 5%`。
- **低饱和语义色**（仅用于状态标签与涨跌微字，禁止高饱和发光块）：
  - 正向/已达成：深色底配 `bg-emerald-500/12 text-emerald-400`；浅色底配 `bg-emerald-50 text-emerald-700`
  - 进行中/警示：深色底配 `bg-amber-500/12 text-amber-400`；浅色底配 `bg-amber-50 text-amber-700`
  - 负向/下降：深色底配 `bg-rose-500/12 text-rose-400`；浅色底配 `bg-rose-50 text-rose-700`

---

## 3. 同心圆角阶梯（Corner Radius Scale）

大组件克制圆角，小胶囊才用全圆角；嵌套容器遵守 `R_outer = R_inner + padding` 的近似同心关系：

| 元素类型 | 推荐圆角 | 禁止反例 |
| :--- | :--- | :--- |
| 外层窗口 / 主框架 | `20px` – `24px` | `36px+` 肥大圆角 |
| 主数据卡片 / 面板 | `14px` – `20px` | `32px–38px` 胶囊状大卡片 |
| 按钮 / 输入框 / 列表高亮行 | `8px` – `12px` | 与外层卡片一样大的圆角 |
| 状态标签 / 小徽章 / 图表柱子 | `4px` – `8px` | 粗钝全圆头柱子 |
| 导航 Tab / 分段选择器 | `999px`（仅限高度 `≤ 40px` 紧凑控件） | 用在大面积内容块上 |

---

## 4. 中英文字体栈与等宽数字 CSS 范例

```css
:root {
  /* 英文几何/现代无衬线优先 + 中文现代无衬线平滑回退 */
  --font-sans: "Plus Jakarta Sans", "Inter", "Geist",
    "MiSans", "PingFang SC", "HarmonyOS Sans SC", "Noto Sans SC",
    -apple-system, BlinkMacSystemFont, sans-serif;

  /* 可选等宽字体（代码、ID、精确时间戳） */
  --font-mono: "JetBrains Mono", "Geist Mono", "Roboto Mono", ui-monospace, monospace;
}

body {
  font-family: var(--font-sans);
  -webkit-font-smoothing: antialiased;
  -moz-osx-font-smoothing: grayscale;
}

/* 铁律：所有 KPI 大数、金额、涨跌幅、时长、表格数值必须加此类 */
.kpi-value,
.data-number,
td[data-numeric="true"] {
  font-variant-numeric: tabular-nums lining-nums;
  font-feature-settings: "tnum" 1, "lnum" 1;
}
```

### 字号与字重对比建议（Dashboard / SaaS 基准）

- **页面主问候/标题**：`24–30px`、`font-semibold`（`600`）、微紧字距 `-0.02em`
- **卡片模块标题**：`15–16px`、`font-medium`（`500`），Title Case 或简短中文
- **核心 KPI 主数字**：`32–44px`、`font-semibold`（`600`）、`tabular-nums`，货币符号 `$` / `¥` 略小一档并降透明度（如 `opacity: 0.45`）以突出真实数字
- **表头 / 微标签**：`11–12px`、`font-medium`、低对比中性灰，仅此处允许 `uppercase tracking-wider`
