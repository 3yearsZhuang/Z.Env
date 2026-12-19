// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { invoke } from "@tauri-apps/api/core";
import { allModules, Modules } from "../lib/modules";
import { demoReadiness } from "../lib/projectReadinessPreview";
import type { Baseline, LaunchReceipt } from "../api/projectLaunch";
import ProjectsView from "./ProjectsView";
import type { TomlEditorProps } from "./TomlEditor";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
vi.mock("./TomlEditor", () => ({
  default: ({ value, onChange }: TomlEditorProps) => (
    <textarea aria-label="配置内容" value={value} onChange={(e) => onChange(e.target.value)} />
  ),
}));
vi.mock("./PresetLibrary", () => ({ default: () => null }));

const a = "/work/甲/同名";
const b = "/work/乙/同名";
const initial = { path: a };
const launch = "打开终端或 IDE";
const register = "登记开发会话";
const review = "核对 Git 基线";
const switcher = () => screen.getByText(/^切换开发会话/);
const summary = () => screen.queryByRole("region", { name: "开发会话" });
const modal = () => within(screen.getByRole("dialog"));
const click = (name: string) => fireEvent.click(screen.getByRole("button", { name }));
const accepted = () => modal().findByText(/系统已接收/);
const loaded = () => screen.findByRole("button", { name: launch });
const invoked = () => vi.mocked(invoke).mock.calls.map(([cmd]) => cmd);

let now: number;
let baseline: Baseline;
let directory: string;
let sequence: number;
beforeEach(() => {
  vi.resetAllMocks();
  now = 1_780_000_000_000;
  vi.spyOn(Date, "now").mockImplementation(() => now);
  Element.prototype.scrollIntoView = vi.fn();
  baseline = { kind: "commit", branch: "feat/start", oid: "1a".repeat(20) };
  sequence = 0;
  directory = a;
  vi.mocked(invoke).mockImplementation(async (cmd, args) => {
    if (cmd === "discover_projects") return [];
    if (cmd === "read_project_config") {
      const requested = (args as { path: string }).path;
      if (requested === "/missing") throw new Error("读取失败");
      directory = requested === "/alias" ? a : requested.replace(/\/mise\.toml$/, "");
      return { path: directory + "/mise.toml", content: "", original: "" };
    }
    if (cmd === "project_readiness")
      return demoReadiness(
        { path: directory, tools: ["node"], hasMiseToml: true },
        { node: "22" },
        allModules,
      );
    if (cmd === "project_launch_plan")
      return {
        projectDirectory: directory,
        baseline,
        targets: ["terminal", "vsCode", "cursor"],
        permit: { planId: "launch-bbc-" + (++sequence).toString(16), expiresAt: now + 120_000 },
      };
    if (cmd === "project_launch_execute")
      return { ...args, projectDirectory: directory, sentAt: now, unused: "PRIVATE_FIELD" };
    if (cmd === "project_git_baseline")
      return { projectDirectory: directory, observedAt: now, baseline };
    if (cmd === "operation_cancel") return;
    throw new Error("Unexpected command: " + cmd);
  });
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

function page(active = true, enabled = true) {
  return (
    <Modules.Provider value={{ enabled: { ...allModules, development: enabled } }}>
      <ProjectsView active={active} openRequest={initial} />
    </Modules.Provider>
  );
}
async function prepare(tool: "终端" | "VS Code" | "Cursor" = "终端") {
  fireEvent.click(await loaded());
  fireEvent.click(await modal().findByRole("radio", { name: tool }));
  return modal().getByRole("button", {
    name: tool === "终端" ? "用终端打开" : "用 " + tool + " 打开",
  });
}
async function start(tool: "终端" | "VS Code" | "Cursor" = "终端") {
  fireEvent.click(await prepare(tool));
  await accepted();
  click(register);
  click("完成");
  return within(summary()!);
}
async function load(path: string) {
  fireEvent.change(screen.getByLabelText("项目目录或配置文件"), { target: { value: path } });
  expect(summary()).toBeNull();
  expect(screen.queryByRole("button", { name: launch })).toBeNull();
  click("读取配置");
  if (path !== "/missing") await loaded();
}

it("只在用户明确登记后显示摘要；回执不是进程证明，不保留授权、单行输出或其他私有字段", async () => {
  const { unmount } = render(page());
  const send = await prepare();
  expect(modal().queryByRole("button", { name: register })).toBeNull();
  fireEvent.click(send);
  await accepted();
  click("完成");
  expect(summary()).toBeNull();
  const storage = vi.spyOn(Storage.prototype, "setItem");
  const next = await prepare("VS Code");
  fireEvent.click(next);
  await accepted();
  click("核对 Node.js");
  expect(modal().getByText(/^node -p /)).toBeTruthy();
  const nonce = modal()
    .getByText(/^node -p /)
    .textContent!.match(/"([a-f0-9]{32})"/)![1];
  const value = JSON.stringify(["zenv-v1", nonce, "node", a, "/PRIVATE_TOOL/bin/node", "22.13.2"]);
  vi.mocked(invoke).mockResolvedValueOnce({
    projectDirectory: a,
    tool: "node",
    version: "22.13.2",
    verdict: "satisfied",
    requirements: { state: "supported", declarations: [{ file: ".nvmrc", version: "22" }] },
  });
  fireEvent.paste(modal().getByLabelText("粘贴目标窗口单行结果"), {
    clipboardData: { getData: () => value },
  });
  await modal().findByText("/PRIVATE_TOOL/bin/node");
  const receiptTime = now;
  now += 2500;
  const before = invoked();
  click(register);
  expect(modal().getByText(/已记入开发会话/)).toBeTruthy();
  expect(modal().queryByRole("button", { name: register })).toBeNull();
  click("完成");
  const panel = summary()!;
  expect(panel.textContent).toContain(a);
  expect(panel.textContent).toContain("VS Code");
  expect(panel.textContent).toContain("未核验进程状态");
  expect(panel.textContent).toContain("未登记服务资源");
  expect(panel.textContent).not.toMatch(
    /PRIVATE_|launch-bbc|node -p|zenv-v1|22\.13\.2|已运行|回传版本符合/,
  );
  expect(Array.from(panel.querySelectorAll("time"), (e) => e.dateTime)).toEqual(
    [now, receiptTime].map((n) => new Date(n).toISOString()),
  );
  expect(within(panel).getByTitle("1a".repeat(20)).textContent).toBe("1a1a1a1a");
  expect(invoked()).toEqual(before);
  expect(storage).not.toHaveBeenCalled();
  unmount();
  render(page());
  await loaded();
  expect(summary()).toBeNull();
});

it("成功的新请求只更新最近目标和基线；拒绝或不符的回执不会覆盖", async () => {
  render(page());
  await start();
  now += 2000;
  baseline = { kind: "commit", branch: null, oid: "be".repeat(32) };
  fireEvent.click(await prepare("Cursor"));
  await accepted();
  expect(modal().getByText(/已记入开发会话/)).toBeTruthy();
  click("完成");
  const panel = summary()!;
  const rows = Array.from(panel.querySelectorAll("dd"), (e) => e.textContent);
  expect(rows[0]).toContain("终端");
  expect(rows[0]).toContain("feat/start");
  expect(rows[1]).toContain("Cursor");
  expect(rows[1]).toContain("分离的 HEAD");
  expect(rows[1]).toContain("bebebebe");
  const before = panel.textContent;
  const send = await prepare("VS Code");
  vi.mocked(invoke).mockResolvedValueOnce({
    planId: "launch-bbc-3",
    projectDirectory: b,
    target: "vsCode",
    sentAt: now,
  });
  fireEvent.click(send);
  await modal().findByRole("alert");
  click("取消");
  expect(summary()?.textContent).toBe(before);
  const denied = await prepare("VS Code");
  vi.mocked(invoke).mockRejectedValueOnce(new Error("系统拒绝"));
  fireEvent.click(denied);
  await modal().findByRole("alert");
  click("取消");
  expect(summary()?.textContent).toBe(before);
});

it("按已读真实目录隔离同名项目，不用输入框猜测；结束不关闭应用也不影响另一项目", async () => {
  render(page());
  baseline = { kind: "absent" };
  expect((await start()).getByText(/打开时未发现/)).toBeTruthy();
  await load(b);
  expect(summary()).toBeNull();
  baseline = { kind: "unknown" };
  expect((await start("VS Code")).getByText(/打开时未取得/)).toBeTruthy();
  await load("/missing");
  await screen.findByText(/读取失败/);
  expect(summary()).toBeNull();
  await load("/alias");
  expect(summary()?.textContent).toContain(a);
  expect(summary()?.textContent).not.toContain("VS Code");
  const before = invoked();
  click("结束会话");
  expect(summary()).toBeNull();
  expect(invoked()).toEqual(before);
  expect(screen.getByRole("button", { name: launch })).toBeTruthy();
  await load(b);
  expect(summary()?.textContent).toContain(b);
  expect(summary()?.textContent).toContain("VS Code");
  await load(a);
  expect(summary()).toBeNull();
});

it("关闭编辑器后可按最近请求找回同名项目，切换只走原来的项目读取流程", async () => {
  render(page());
  await start();
  expect(screen.queryByText(/^切换开发会话/)).toBeNull();
  await load(b);
  now += 1000;
  await start("Cursor");
  click("关闭项目");
  const before = invoked();
  fireEvent.click(switcher());
  const rows = within(switcher().parentElement!).getAllByRole("listitem");
  expect(rows.map((row) => row.querySelector("code")?.textContent)).toEqual([b, a]);
  expect(rows[0].textContent).toContain("Cursor");
  expect(invoked()).toEqual(before);
  click("切换项目 " + a);
  await loaded();
  expect(summary()?.textContent).toContain(a);
  expect(summary()?.textContent).not.toContain(b);
  expect(invoke).toHaveBeenCalledWith("read_project_config", { path: a, expectedDirectory: a });
  expect(invoked().slice(before.length)).toEqual(["read_project_config", "project_readiness"]);
  fireEvent.click(switcher());
  const after = invoked();
  click("结束会话 " + b);
  expect(screen.queryByText(/^切换开发会话/)).toBeNull();
  expect(summary()?.textContent).toContain(a);
  expect(invoked()).toEqual(after);
});

it("切换保护未保存的草稿，取消后保持原项目，确认后才重新读取", async () => {
  render(page());
  await start();
  await load(b);
  const draft = await screen.findByLabelText("配置内容");
  fireEvent.change(draft, { target: { value: "unsaved" } });
  const before = invoked();
  fireEvent.click(switcher());
  click("切换项目 " + a);
  expect(modal().getByText(a)).toBeTruthy();
  click("取消");
  expect(screen.getByDisplayValue("unsaved")).toBe(draft);
  expect(invoked()).toEqual(before);
  expect(summary()).toBeNull();
  click("切换项目 " + a);
  click("放弃修改并读取");
  await screen.findByRole("region", { name: "开发会话" });
  expect(screen.queryByDisplayValue("unsaved")).toBeNull();
  expect(summary()?.textContent).toContain(a);
});

it.each([
  { label: "直接切换", draft: "", returned: b + "/mise.toml" },
  { label: "确认放弃草稿后切换", draft: "unsaved", returned: "/work/丙/同名/.mise.toml" },
])("$label：原目录改指同名项目时，不替换编辑器或记录错误目录", async ({ draft, returned }) => {
  const onOpened = vi.fn();
  render(<ProjectsView openRequest={initial} onOpened={onOpened} />);
  await start();
  await load(b);
  const editor = await screen.findByLabelText("配置内容");
  if (draft) fireEvent.change(editor, { target: { value: draft } });
  onOpened.mockClear();
  const before = invoked().length;
  vi.mocked(invoke).mockResolvedValueOnce({
    path: returned,
    content: "unexpected",
    original: "unexpected",
  });
  fireEvent.click(switcher());
  click("切换项目 " + a);
  if (draft) {
    expect(modal().getByText(a)).toBeTruthy();
    expect(invoked()).toHaveLength(before);
    click("放弃修改并读取");
  }
  expect((await screen.findByRole("alert")).textContent).toContain("会话目录已变化");
  expect(screen.getByLabelText("配置内容")).toBe(editor);
  expect((editor as HTMLTextAreaElement).value).toBe(draft);
  expect(screen.getByRole("button", { name: "保存配置" }).hasAttribute("disabled")).toBe(true);
  expect(screen.getByRole("button", { name: "保存并安装" }).hasAttribute("disabled")).toBe(true);
  expect(summary()).toBeNull();
  expect(onOpened).not.toHaveBeenCalled();
  expect(vi.mocked(invoke).mock.calls.slice(before)).toEqual([
    ["read_project_config", { path: a, expectedDirectory: a }],
  ]);
});

it("会话目录未变时允许切换到该目录的隐藏配置文件", async () => {
  render(page());
  await start();
  click("关闭项目");
  fireEvent.click(switcher());
  const path = a + "/.mise.toml";
  vi.mocked(invoke).mockResolvedValueOnce({ path, content: "hidden", original: "hidden" });
  click("切换项目 " + a);
  await loaded();
  expect(summary()?.textContent).toContain(a);
  expect(screen.getByDisplayValue(path)).toBeTruthy();
  expect(await screen.findByDisplayValue("hidden")).toBeTruthy();
});

it("会话目录失效时不切换摘要，可就地结束失效记录，其他项目仍可恢复", async () => {
  render(page());
  await start();
  await load(b);
  await start("Cursor");
  fireEvent.click(switcher());
  vi.mocked(invoke).mockRejectedValueOnce(new Error("目录已移动"));
  click("切换项目 " + a);
  await screen.findByText(/目录已移动/);
  expect(summary()).toBeNull();
  const before = invoked();
  fireEvent.click(switcher());
  click("结束会话 " + a);
  expect(invoked()).toEqual(before);
  click("切换项目 " + b);
  await loaded();
  expect(summary()?.textContent).toContain("Cursor");
  expect(screen.queryByText(/^切换开发会话/)).toBeNull();
});

it("停用开发环境清除其他会话和未确认的会话切换，保留草稿", async () => {
  const { rerender } = render(page());
  await start();
  await load(b);
  fireEvent.change(await screen.findByLabelText("配置内容"), { target: { value: "unsaved" } });
  fireEvent.click(switcher());
  click("切换项目 " + a);
  expect(modal().getByText(a)).toBeTruthy();
  rerender(page(true, false));
  expect(screen.queryByRole("dialog")).toBeNull();
  rerender(page());
  expect(screen.queryByText(/^切换开发会话/)).toBeNull();
  expect(screen.getByDisplayValue("unsaved")).toBeTruthy();
  expect(directory).toBe(b);
});

it("按需比较首次和最近请求，完整提交不同但前八位相同也能区分，复核不更新请求", async () => {
  render(page());
  await start();
  now += 100;
  baseline = { kind: "commit", branch: null, oid: "1a".repeat(4) + "af".repeat(16) };
  fireEvent.click(await prepare("Cursor"));
  await accepted();
  click("完成");
  const panel = within(summary()!);
  const before = invoked();
  expect(before).not.toContain("project_git_baseline");
  now += 100;
  baseline = { kind: "commit", branch: "feat/start", oid: baseline.oid };
  click(review);
  const result = await panel.findByRole("status");
  expect(result.textContent).toContain("与首次请求相比，提交已变化");
  expect(result.textContent).toContain("与最近请求相比，分支已变化");
  expect(within(result).getByText(baseline.oid)).toBeTruthy();
  expect(panel.getByText("1a".repeat(20))).toBeTruthy();
  expect(result.textContent).toContain("未检查未提交的改动");
  expect(invoke).toHaveBeenLastCalledWith("project_git_baseline", { path: a });
  const mark = panel.getByRole("button", { name: "自报通过" });
  fireEvent.click(mark);
  expect(mark.getAttribute("aria-pressed")).toBe("true");
  expect(panel.getByText(/用户自报，未验证/)).toBeTruthy();
  const key = Object.keys(mark).find((item) => item.startsWith("__reactProps$"))!;
  const old = (Reflect.get(mark, key) as { onClick: () => void }).onClick;

  const clipboard = vi.fn().mockResolvedValue(undefined);
  const originalClipboard = Object.getOwnPropertyDescriptor(navigator, "clipboard");
  Object.defineProperty(navigator, "clipboard", {
    configurable: true,
    value: { writeText: clipboard },
  });
  const copy = panel.getByRole("button", { name: "复制脱敏测试摘要" });
  const copyKey = Object.keys(copy).find((item) => item.startsWith("__reactProps$"))!;
  const oldCopy = (Reflect.get(copy, copyKey) as { onClick: () => void }).onClick;
  try {
    fireEvent.click(copy);
    await panel.findByText("已复制测试交付摘要。");
    expect(clipboard).toHaveBeenCalledExactlyOnceWith(
      [
        "### 本地测试交付摘要（用户自报，未验证）",
        "- 测试状态：通过",
        "- Git 基线观察时间（UTC）：" + new Date(now).toISOString(),
        "- 未验证测试覆盖该提交、未提交改动或当前工作区。",
      ].join("\n"),
    );
    baseline = { kind: "commit", branch: null, oid: baseline.oid };
    click(review);
    const again = await panel.findByRole("status");
    expect(again.textContent).toContain("与首次请求相比，分支和提交已变化");
    expect(again.textContent).toContain("与最近请求一致");
    act(() => {
      old();
      oldCopy();
    });
    expect(clipboard).toHaveBeenCalledTimes(1);
    expect(panel.queryByRole("button", { name: "复制脱敏测试摘要" })).toBeNull();
    expect(panel.getByRole("button", { name: "自报通过" }).getAttribute("aria-pressed")).toBe(
      "false",
    );
    expect(panel.queryByText(/用户自报，未验证/)).toBeNull();
    expect(panel.getAllByRole("definition")).toHaveLength(2);
    expect(invoked().slice(before.length)).toEqual([
      "project_git_baseline",
      "project_git_baseline",
    ]);
  } finally {
    if (originalClipboard) Object.defineProperty(navigator, "clipboard", originalClipboard);
    else Reflect.deleteProperty(navigator, "clipboard");
  }
});

it("缺少引用时不声称一致，失败清空旧结果且不回显原生错误，支持重试", async () => {
  render(page());
  baseline = { kind: "absent" };
  const panel = await start();
  click(review);
  expect((await panel.findByRole("status")).textContent).toContain("无法与最近请求");
  vi.mocked(invoke).mockRejectedValueOnce(new Error("PRIVATE_FIELD"));
  click(review);
  await panel.findByRole("alert");
  expect(panel.queryByRole("status")).toBeNull();
  expect(summary()?.textContent).not.toContain("PRIVATE_FIELD");
  baseline = { kind: "unknown" };
  click(review);
  expect((await panel.findByRole("status")).textContent).toContain("无法读取当前目录");
  expect(panel.queryByRole("alert")).toBeNull();
});

it("重新载入或收到新回执后丢弃迟到的复核结果，即使目录及时间相同", async () => {
  render(page());
  await start();
  for (const action of ["reload", "receipt"]) {
    let finish!: () => void;
    vi.mocked(invoke).mockReturnValueOnce(
      new Promise((resolve) => {
        finish = () => resolve({ projectDirectory: a, observedAt: now, baseline });
      }),
    );
    click(review);
    expect(screen.getByRole("button", { name: "核对中…" }).hasAttribute("disabled")).toBe(true);
    if (action === "reload") {
      click("重新读取");
      await loaded();
    } else {
      fireEvent.click(await prepare("VS Code"));
      await accepted();
      click("完成");
    }
    await act(async () => finish());
    expect(within(summary()!).queryByRole("status")).toBeNull();
  }
  click(review);
  await within(summary()!).findByRole("status");
  await load(b);
  await load(a);
  expect(within(summary()!).queryByRole("status")).toBeNull();
});

it("登记及自动更新拒绝过期或乱序的回执，不重发打开请求", async () => {
  render(page());
  fireEvent.click(await prepare());
  await accepted();
  now += 120001;
  click(register);
  expect(modal().getByText(/未记入会话/)).toBeTruthy();
  click("完成");
  expect(summary()).toBeNull();
  await start();
  const before = summary()?.textContent;
  now += 1000;
  const send = await prepare("Cursor");
  vi.mocked(invoke).mockResolvedValueOnce({
    planId: "launch-bbc-3",
    projectDirectory: a,
    target: "cursor",
    sentAt: now - 5000,
  });
  fireEvent.click(send);
  await accepted();
  expect(modal().getByText(/未记入会话/)).toBeTruthy();
  click("完成");
  expect(summary()?.textContent).toBe(before);
  expect(invoked().filter((c) => c === "project_launch_execute")).toHaveLength(3);
});

it("切走时失效的迟到回执不能改写新请求、另一目录或停用后的会话", async () => {
  const { rerender } = render(page());
  await start();
  const send = await prepare("Cursor");
  let finish!: (v: LaunchReceipt) => void;
  vi.mocked(invoke).mockReturnValueOnce(
    new Promise<LaunchReceipt>((resolve) => {
      finish = resolve;
    }),
  );
  fireEvent.click(send);
  rerender(page(false));
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(summary()).toBeNull();
  rerender(page());
  now += 1000;
  fireEvent.click(await prepare("VS Code"));
  await accepted();
  await act(async () =>
    finish({ projectDirectory: a, planId: "launch-bbc-2", target: "cursor", sentAt: now }),
  );
  expect(modal().getByText(/系统已接收/).textContent).toContain("VS Code");
  click("完成");
  expect(summary()?.textContent).not.toContain("Cursor");
  expect(summary()?.textContent).toContain("VS Code");
  await load(b);
  await start();
  const late = await prepare("Cursor");
  let lateFinish!: (v: LaunchReceipt) => void;
  vi.mocked(invoke).mockReturnValueOnce(
    new Promise<LaunchReceipt>((resolve) => {
      lateFinish = resolve;
    }),
  );
  fireEvent.click(late);
  rerender(page(true, false));
  expect(summary()).toBeNull();
  expect(screen.queryByRole("button", { name: launch })).toBeNull();
  rerender(page());
  await act(async () =>
    lateFinish({ projectDirectory: b, planId: "launch-bbc-5", target: "cursor", sentAt: now }),
  );
  expect(summary()).toBeNull();
  await load(a);
  expect(summary()).toBeNull();
});

it("切换到同名项目时，旧项目未完成的系统回执不更新任何一边", async () => {
  const { rerender } = render(page());
  await start();
  const send = await prepare("Cursor");
  let finish!: (value: LaunchReceipt) => void;
  vi.mocked(invoke).mockReturnValueOnce(
    new Promise<LaunchReceipt>((done) => {
      finish = done;
    }),
  );
  fireEvent.click(send);
  const next = { path: b };
  rerender(
    <Modules.Provider value={{ enabled: allModules }}>
      <ProjectsView active openRequest={next} />
    </Modules.Provider>,
  );
  await screen.findByDisplayValue(b + "/mise.toml");
  expect(summary()).toBeNull();
  now += 500;
  await start("VS Code");
  await act(async () =>
    finish({ planId: "launch-bbc-2", projectDirectory: a, target: "cursor", sentAt: now }),
  );
  expect(summary()?.textContent).toContain(b);
  expect(summary()?.textContent).not.toContain("Cursor");
  await load(a);
  expect(summary()?.textContent).toContain("终端");
  expect(summary()?.textContent).not.toContain("Cursor");
});

it("浏览器示例和非 macOS 手动入口没有登记权限", async () => {
  const macOSPreview = (
    <Modules.Provider value={{ enabled: allModules, preview: true }}>
      <ProjectsView openRequest={initial} />
    </Modules.Provider>
  );
  const { unmount } = render(macOSPreview);
  const previewLauncher = await loaded();
  vi.mocked(invoke).mockResolvedValueOnce({
    projectDirectory: a,
    baseline,
    targets: ["terminal"],
    permit: null,
  });
  fireEvent.click(previewLauncher);
  const previewButton = await modal().findByRole("button", { name: "用终端打开" });
  expect(previewButton.hasAttribute("disabled")).toBe(true);
  fireEvent.click(previewButton);
  expect(modal().queryByRole("button", { name: register })).toBeNull();
  expect(summary()).toBeNull();
  unmount();
  const catalog = {
    platform: "linux",
    schemaVersion: 1 as const,
    revision: 1,
    firstRun: false,
    enabled: allModules,
    modules: [],
  };
  render(
    <Modules.Provider value={{ enabled: allModules, catalog }}>
      <ProjectsView openRequest={initial} />
    </Modules.Provider>,
  );
  fireEvent.click(await loaded());
  expect(modal().getByText(/手动打开/)).toBeTruthy();
  expect(modal().queryByRole("button", { name: register })).toBeNull();
  expect(invoked()).not.toContain("project_launch_execute");
});

it("explicitly picks both folders without launching and drops a linked result when leaving Develop", async () => {
  const original = vi.mocked(invoke).getMockImplementation()!;
  let later: ((value: unknown) => void) | undefined;
  vi.mocked(invoke).mockImplementation(async (command, args) => {
    if (command !== "project_worktree_link") return original(command, args);
    const { intent } = args as { intent: { kind: string; id: string } };
    expect(Object.keys(intent).sort()).toEqual(["id", "kind"]);
    if (intent.kind === "main") return "mainSelected";
    if (intent.kind === "cancel") return null;
    return new Promise((resolve) => {
      later = resolve;
    });
  });
  const catalog = {
    schemaVersion: 1 as const,
    platform: "macos" as const,
    revision: 1,
    firstRun: false,
    enabled: allModules,
    modules: [],
  };
  render(
    <Modules.Provider value={{ enabled: allModules, catalog }}>
      <ProjectsView active openRequest={initial} />
    </Modules.Provider>,
  );
  await loaded();
  click("继续开发");
  click("选择主仓库目录");
  fireEvent.click(await screen.findByRole("button", { name: "选择链接目录" }));
  await act(async () => later?.("linkedMetadata"));
  expect(screen.getByText("已核对这两个目录的 Git worktree 链接元数据。")).toBeTruthy();
  click("选择主仓库目录");
  fireEvent.click(await screen.findByRole("button", { name: "选择链接目录" }));
  click("准备环境");
  await act(async () => later?.("linkedMetadata"));
  expect(screen.queryByText("已核对这两个目录的 Git worktree 链接元数据。")).toBeNull();
  expect(invoked()).not.toContain("project_launch_plan");
  expect(invoked()).not.toContain("project_launch_execute");
  expect(invoked()).not.toContain("project_git_baseline");
});

it("revises a manual two-task resource collision without probing or launching", async () => {
  render(page());
  await loaded();
  const before = invoked();
  click("继续开发");
  click("核对双任务资源草案");
  const area = within(screen.getByRole("region", { name: "双任务资源草案" }));
  const field = (name: string) => area.getByRole("textbox", { name });
  fireEvent.change(field("任务 A 回环 TCP 端口"), { target: { value: "54001" } });
  const portB = field("任务 B 回环 TCP 端口");
  fireEvent.change(portB, { target: { value: "54001" } });
  fireEvent.change(field("任务 A 可写卷名称"), { target: { value: "shared-test" } });
  fireEvent.change(field("任务 B 可写卷名称"), { target: { value: "shared-test" } });
  click("核对当前两份声明");
  expect(area.getByText(/两份声明使用相同端口/)).toBeTruthy();
  expect(area.getByText(/无法比较；需两个受支持名称/)).toBeTruthy();
  fireEvent.click(area.getByRole("checkbox", { name: "两份可写卷声明使用同一命名空间" }));
  expect(area.queryByRole("list", { name: "资源声明核对结果" })).toBeNull();
  click("核对当前两份声明");
  expect(area.getByText(/命名空间中卷名相同/)).toBeTruthy();
  click("修改任务 B 的端口");
  expect(document.activeElement).toBe(portB);
  fireEvent.change(portB, { target: { value: "54002" } });
  expect(area.queryByRole("list", { name: "资源声明核对结果" })).toBeNull();
  click("核对当前两份声明");
  expect(area.getByText(/这两份声明的端口不同/)).toBeTruthy();
  const oldButton = area.getByRole("button", { name: "核对当前两份声明" });
  const oldToggle = area.getByRole("button", { name: "收起双任务资源草案" });
  const reactProps = (element: HTMLElement) =>
    Reflect.get(
      element,
      Object.keys(element).find((key) => key.startsWith("__reactProps$"))!,
    );
  const staleReview = reactProps(oldButton).onClick;
  const staleEdit = reactProps(portB).onChange;
  const staleToggle = reactProps(oldToggle).onClick;
  click("收起双任务资源草案");
  click("核对双任务资源草案");
  act(() => {
    staleEdit({ currentTarget: { value: "54001" } });
    staleReview();
    staleToggle();
  });
  expect(area.queryByRole("list", { name: "资源声明核对结果" })).toBeNull();
  expect(field("任务 B 回环 TCP 端口")).toHaveProperty("value", "54002");
  click("核对当前两份声明");
  expect(area.getByText(/这两份声明的端口不同/)).toBeTruthy();
  click("准备环境");
  click("继续开发");
  expect(screen.queryByRole("list", { name: "资源声明核对结果" })).toBeNull();
  click("核对双任务资源草案");
  expect(screen.getByRole("textbox", { name: "任务 B 回环 TCP 端口" })).toHaveProperty("value", "");
  expect(invoked()).toEqual(before);
});
