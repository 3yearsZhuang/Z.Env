# 文案提纯指南（AI 废话黑名单 & 业务替换表）

> 出品：**吴哲轩Chris**｜本文件供 `de-ai-ui` 在清理 AI 生成的浮夸套话、重构真实业务文案时按需读取。中英文双语通用。

---

## 1. AI 腔废话黑名单（发现即删或重写）

### 英文高频 AI 废话
- **过度热情与感叹号**：`Welcome Back!!`、`Awesome!`、`Great job!`、任何 `!` 或 `!!`
- **强行贴 AI 标签**：`AI-powered`、`AI-generated`、`AI workspace`、`Total AI Orders`、`TOP AI CAMPAIGNS`、`View Full AI Report`、`Auto`
- **空洞营销大词**：`Empowering your all-in-one...`、`business intelligence`、`real-time synergy metrics`、`holistic position summary`、`comprehensive insights`、`supercharge`、`unlock next-gen`、`seamless workflow`
- **全大写嘶吼标题**：`OVERVIEW METRICS`、`REVENUE PERFORMANCE OVERVIEW`、`WEEKLY TRAFFIC ANALYTICS`、`CUSTOMER ACTIVITY MATRIX`

### 中文高频 AI 废话
- **营销大词堆砌**：「全链路赋能」「一站式智能商业洞察」「实时协同核心指标」「AI 驱动的智能化总览」「全面掌控您的业务脉搏」「一键开启高效未来」
- **强行加 AI 前缀**：「AI 订单总数」「AI 智能工作台」「AI 顶级活动榜单」「查看完整 AI 报告」
- **感叹号与鸡汤副标题**：「欢迎回来，张三！！」「今天也要元气满满哦！」「已完成 72%，继续加油！」

---

## 2. 真实产品文案替换对照表

### 英文界面对照（以实际项目重构为例）

| 页面位置 | ❌ AI 生成初稿 | ✅ 提纯后真实业务文案 | 改造逻辑 |
| :--- | :--- | :--- | :--- |
| 顶栏搜索框 | `Search AI workspace...` | `Search for anything...` / `Search...` | 去掉多余 AI 前缀 |
| 页面主问候 | `👋 Welcome Back, Arthur!! ✨` + 冗长副标题 | `Morning, Arthur`（直接删掉空洞副标题） | 克制自然，不写无信息量宣传语 |
| 概览卡片 | `OVERVIEW METRICS` + `This is your AI-generated holistic position overview summary!!` | `Overview` + `This is current position overview` | Title Case + 删掉 `AI-generated / holistic / !!` |
| 核心收入图 | `REVENUE PERFORMANCE OVERVIEW` + `Total Gross Revenue` / `Estimated Taxes` / `Pending Owes` | `Revenue` + `Total Revenue` / `Taxes` / `Owes` | 去掉重复修饰词，缩短扫视成本 |
| 右侧 KPI 指标 | `TOTAL USERS 🔥 +2.8%!!` / `AVG DURATION 🚀 +2.8%` | `Users 2.8% ↑` / `Sessions Duration 2.8% ↑` | 真实业务名 + 简洁方向箭头 |
| 折线图卡片 | `WEEKLY TRAFFIC ANALYTICS` / `Total AI Orders` / `Comprehensive AI order insights for this week!` | `Weekly Traffic` / `Orders` / `This is the total orders for this week` | 去冗余后缀与 AI 词 |
| 热力图卡片 | `CUSTOMER ACTIVITY MATRIX` / `Low · Mid · High · Peak🔥` | `Customer by Time` / `500> · 1,000> · 2,000> · 3,000>` | 图例用真实区间数字代替模糊形容词 |
| 列表状态词 | `TOP AI CAMPAIGNS` / `Done ✅` / `Wait ⏳` | `Highest Campaign` / `Achieved` / `On-Process` | 专业状态术语替代口语+Emoji |

### 中文界面对照（SaaS / B 端 / Web 通用）

| 页面位置 | ❌ AI 生成初稿 | ✅ 提纯后真实业务文案 |
| :--- | :--- | :--- |
| 顶部问候 | `👋 欢迎回来，陈总！！✨ 赋能您的一站式 AI 智能商业洞察` | `早上好，陈明`（删掉宣传副标题） |
| 指标卡标题 | `✨ 智能营收表现全览` / `AI 生成综合状态摘要！` | `营收趋势` / `当前周期营收分布` |
| 图例区间 | `低 · 中 · 高 · 爆火🔥` | `500+ · 1,000+ · 2,000+ · 3,000+` |
| 数据对比 | `订单量：3,002（AI 统计）` | `3,002 单` · `较上周 +12.4%` |
| 状态标签 | `已完成 ✅` / `等待中 ⏳` / `超级达人 🌟` | `已达成` / `进行中` / `合作达人` |
| 操作按钮 | `🚀 查看完整 AI 智能报告` / `⚡ 智能管理` | `导出报表` 或简洁图标按钮 |

---

## 3. 数据对比与信息密度法则

1. **用具体区间/同比替代空泛形容词**：能写 `500+ / 1,000+ / 2,000+` 就不要写 `Low / Mid / High`；能写 `较上月 +2.8%` 就不要写 `表现优异`。
2. **明确主次数字格式**：
   - 金额与千分位统一规范（如 `$93,012.02` 或 `¥93,012.02`），货币符号弱化对比度；
   - 百分比统一保留 1 位小数（`+28.1%`、`2.8%`），正负号与涨跌箭头风格全页统一；
   - 列表中的「实际值 vs 目标值」（如 `$880` / `$880`）必须同列右对齐或等宽左对齐，严禁混杂不同小数位。
