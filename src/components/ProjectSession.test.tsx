// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { invoke } from "@tauri-apps/api/core";
import { allModules, Modules } from "../lib/modules";
import { demoReadiness } from "../lib/projectReadinessPreview";
import type { Baseline, LaunchReceipt } from "../api/projectLaunch";
import ProjectsView from "./ProjectsView";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
vi.mock("./TomlEditor", () => ({ default: () => null }));
vi.mock("./PresetLibrary", () => ({ default: () => null }));

const a = "/work/甲/同名";
const b = "/work/乙/同名";
const initial = { path: a };
const launch = "打开终端或 IDE";
const register = "登记开发会话";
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
