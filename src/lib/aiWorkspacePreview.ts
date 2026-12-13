// Vite 浏览器示例。只生成界面所需的差异样例，真实文件和预览身份均由桌面端处理。
import {
  clients,
  category,
  type Asset,
  type Change,
  type Client,
  type Preview,
  type Workspace,
} from "../api/aiWorkspace";

const samples: Asset[] = [
  {
    name: "docs",
    title: "文档检索",
    clients: ["codex", "claude", "gemini"],
    data: { type: "http", url: "https://docs.example.com/mcp" },
  },
  {
    name: "project-index",
    title: "代码索引",
    clients: ["codex", "claude"],
    data: { type: "stdio", command: "project-index", args: ["--stdio"] },
  },
  {
    name: "design",
    title: "设计资源",
    clients: [],
    data: { type: "http", url: "https://design.example.com/mcp" },
  },
  {
    name: "review",
    title: "变更审查",
    clients: ["codex", "gemini"],
    data: {
      type: "skill",
      description: "提交前审查改动及测试范围。",
      body: "先查看本次差异，列出受影响的模块，再运行相关测试。",
    },
  },
  {
    name: "release-notes",
    title: "发布说明",
    clients: ["claude"],
    data: {
      type: "skill",
      description: "将改动整理为面向用户的版本说明。",
      body: "按功能、修复和迁移三类归纳改动。",
    },
  },
  {
    name: "workflow",
    title: "项目约定",
    clients: ["codex", "claude", "gemini"],
    data: {
      type: "prompt",
      body: "请用中文回复。修改前先阅读项目文档，完成后列出实际运行的测试。",
    },
  },
  {
    name: "tests",
    title: "测试规范",
    clients: ["codex"],
    data: { type: "prompt", body: "新增功能需要测试。用临时目录隔离写入。" },
  },
];

export function demoWorkspace(project: string): Workspace {
  return { project, revision: "demo", assets: samples, undo: null, warnings: [] };
}

function sampleFile({ name, data }: Asset, c: Client) {
  if (data.type === "skill")
    return [
      { codex: ".agents", claude: ".claude", gemini: ".gemini" }[c] +
        "/skills/" +
        name +
        "/SKILL.md",
      "---\nname: " +
        name +
        "\ndescription: " +
        JSON.stringify(data.description) +
        "\n---\n\n" +
        data.body,
    ];
  if (data.type === "prompt")
    return [
      { codex: "AGENTS.md", claude: "CLAUDE.md", gemini: "GEMINI.md" }[c],
      "<!-- zenv:prompt " + name + " -->\n" + data.body + "\n<!-- /zenv:prompt " + name + " -->",
    ];
  if (c === "codex")
    return [
      ".codex/config.toml",
      "[mcp_servers." +
        name +
        "]\n" +
        (data.type === "http"
          ? "url = " + JSON.stringify(data.url)
          : "command = " + JSON.stringify(data.command) + "\nargs = " + JSON.stringify(data.args)),
    ];
  const server =
    c === "claude"
      ? data
      : data.type === "http"
        ? { httpUrl: data.url }
        : { command: data.command, args: data.args };
  return [
    c === "claude" ? ".mcp.json" : ".gemini/settings.json",
    JSON.stringify({ mcpServers: { [name]: server } }, null, 2),
  ];
}

export function demoPreview({ project, change }: { project: string; change: Change }): Preview {
  const { asset, remove } = change;
  const old = samples.find((a) => a.name === asset.name && category(a) === category(asset));
  const result: Preview = { project, id: "demo", files: [] };
  for (const c of clients) {
    const selects = (a?: Asset) =>
      a?.clients.includes(c) &&
      !(a.data.type === "skill" && c === "gemini" && a.clients.includes("codex"));
    const [path, content] = sampleFile(asset, c);
    const before = old && selects(old) ? sampleFile(old, c)[1] : null;
    const after = !remove && selects(asset) ? content : null;
    if (before !== after) result.files.push({ path, before, after });
  }
  return result;
}
