# Figma 设计稿执行手册（配合 Figma MCP）

> 出品：**吴哲轩Chris**｜当用户要求直接改造 Figma 画板时，先加载环境中的 `figma-use` Skill（如有），再按本手册将四步规范映射为精确的 Figma Plugin API 操作。

---

## 执行前准备

1. 先只读检查目标画板结构（`get_metadata` 或只读 `use_figma` 盘点子节点尺寸、位置、Auto Layout、填充、描边、圆角与文本节点）。
2. **保留原稿可对比**：除非用户明确要求原地覆盖，建议先克隆原画板（或新建相邻对比画板）再执行改造，方便用户直观看到 Before / After。
3. **尊重原极性**：先读取原画板根 Frame 的 `fills` 亮度，判断原稿属于深色极性还是浅色极性，再按 [design-tokens.md](./design-tokens.md) 的对应中性灰阶提纯，不擅自反转深浅。

---

## 四步规范 → Figma API 精确映射

### Step 1：统一间距与栅格（Auto Layout）
- 根容器与主要行/列容器统一启用 Auto Layout（`layoutMode: 'VERTICAL' | 'HORIZONTAL'`）：
  - 外边距 `paddingTop / Right / Bottom / Left` 收紧到 `8px` 倍数（如统一 `20` 或 `24`）；
  - 主区块 `itemSpacing` 统一 `16`（紧凑指标列统一 `8`）；
  - 并列同级卡片在水平容器内统一设置 `layoutSizingHorizontal = 'FILL'`，彻底消除不等宽错位。

### Step 2：视觉降噪（Fills / Strokes / CornerRadius）
- **中性底色提纯**：
  - 将根 Frame 和卡片的 `GRADIENT_LINEAR` 或带蓝紫偏色的 `SOLID` 填充替换为纯中性灰度（深色参考 `{r: 0.039, g: 0.039, b: 0.039}` `#0A0A0A` 底 + `{r: 0.106, g: 0.106, b: 0.106}` `#1B1B1B` 卡片；浅色参考 `#F7F7F8` 底 + `#FFFFFF` 卡片）；
- **清多余描边**：
  - 遍历所有卡片与 KPI 块，将装饰性 `strokes` 设为空数组 `[]`（或仅在浅色白卡上留 `opacity: 0.07` 的中性细线），同时清除发光外投影（`DROP_SHADOW` 带彩色 `color` 的光晕）；
- **收紧圆角**：
  - 根画板 `cornerRadius = 24`；主卡片 `cornerRadius = 16 ~ 22`；内部小按钮/标签 `8 ~ 12`；
- **单主色收束**：
  - 全画板仅保留 `1` 个产品主色用于当前激活 Tab、核心进度与主数据系列，其余高饱和装饰色降为中性灰或低饱和语义色。

### Step 3：去 Emoji & 图表精修
- **文本清理 Emoji**：修改任何 `TEXT` 节点前，必须先通过 `node.getStyledTextSegments(['fontName'])` 逐一 `await figma.loadFontAsync(font)`，再用正则剥离装饰性 Emoji 字符；
- **替换单色线性图标**：用简洁 `1.5px` 描边矢量图形（`createVector` / 已有图标组件实例）替代原 Emoji 位置，颜色设低对比中性灰；
- **图表精修**：
  - 柱状图改用 `cornerRadius = 5` 的分段叠层矩形（顶层叠加斜线纹理或低透明度色块）；
  - 折线图用平滑贝塞尔路径（`vectorPaths` 三次贝塞尔 `C` 指令）+ `1px` 垂直准星线；
  - 热力图格子统一 `cornerRadius = 5`、`itemSpacing = 4~6`，按单主色 4–5 档透明度分级。

### Step 4：文案提纯与字体等宽数字
- 批量扫描所有 `TEXT` 节点：
  1. 按 [copy-purification.md](./copy-purification.md) 清除 AI 废话与 `!`/`!!`，改写为精简业务名词与真实区间数据；
  2. 先调用 `await figma.listAvailableFontsAsync()` 确认可用字体（优先加载 `Plus Jakarta Sans` / `Inter` / 中文 `MiSans` / `Noto Sans SC`），再统一替换掉粗糙默认 `Arial`；
  3. 仅在极小表头保留 `textCase = 'UPPER'`，主/卡片标题改为 `textCase = 'ORIGINAL'`；
  4. 对 KPI 大数、金额与表格数字列设置等宽数字特性（或开启对应 OpenType `tnum` / 对齐布局），确保列对齐不跳动。

---

## 视觉验收

改造完成后，调用 `await frame.screenshot({ scale: 1 })` 或 `get_screenshot` 实际查看画板成图，逐项核对 `SKILL.md` 中的 6 条交付自检清单（间距、中性色与单主色、描边圆角、0 Emoji、真实文案、字体对齐），发现裁切或遗漏立即修复。
