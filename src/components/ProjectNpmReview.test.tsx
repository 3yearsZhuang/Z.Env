// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { invoke } from "@tauri-apps/api/core";
import type { NpmPreview, NpmInstall } from "../api/projectNpm";
import { installNpm, npmPreview } from "../api/projectNpm";
import { allModules, Modules } from "../lib/modules";
import { demoReadiness } from "../lib/projectReadinessPreview";
import ProjectReadiness from "./ProjectReadiness";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
const directory = "/tmp/测试项目";
const sample = { path: directory, tools: ["node"], hasMiseToml: true };
const plan: NpmInstall = {
  kind: "install",
  planId: "npm-ac1-1",
  expiresAt: 0,
  node: "22.1.0",
  npm: "10.8.0",
  executable: "/opt/mise/installs/node/22.1.0/bin/node",
};
const payload: NpmPreview = {
  projectDirectory: directory,
  direct: [{ name: "vite", locked: "7.1.0", installed: null }],
  packageCount: 3,
  packagesWithHooks: 1,
  hooks: ["prepare"],
  decision: plan,
};
const verified = {
  schemaVersion: 1,
  action: "installNpmDependencies",
  id: plan.planId,
  status: "completed",
  outcome: "verified",
  steps: ["preflight", "command", "verify"].map((kind) => ({ kind, status: "completed" })),
};
const calls = () => vi.mocked(invoke).mock.calls.map(([c]) => c);
const dialog = () => within(screen.getByRole("dialog"));
const click = (name: string) => fireEvent.click(dialog().getByRole("button", { name }));
const preview = async () => {
  fireEvent.click(await screen.findByRole("button", { name: "准备开发" }));
  await dialog().findByText("核对 npm 依赖");
};
const review = async () => {
  await preview();
  click("核对 npm 依赖");
  return dialog().findByRole("button", { name: "确认下载并安装" });
};
let enabled = allModules;
let current: NpmPreview;
beforeEach(() => {
  vi.resetAllMocks();
  enabled = allModules;
  plan.expiresAt = Date.now() + 120000;
  current = payload;
  vi.mocked(invoke).mockImplementation(async (cmd) => {
    if (cmd === "project_readiness") return demoReadiness(sample, { node: "22" }, enabled);
    if (cmd === "project_npm_plan") return current;
    if (cmd === "project_npm_execute") return verified;
    if (cmd === "operation_cancel") return;
    throw Error("unexpected IPC " + cmd);
  });
});
afterEach(cleanup);

describe("从只读准备预览进入独立步骤", () => {
  it("选择工具或领域时关闭预览，只跳转一次，不执行其他步骤", async () => {
    const onCheck = vi.fn(),
      openAi = vi.fn(),
      navigate = vi.fn();
    render(
      <ProjectReadiness
        directory={directory}
        active
        dirty={false}
        {...{ onCheck, openAi, navigate }}
      />,
    );
    await preview();
    click("核对 Node.js");
    await waitFor(() => expect(onCheck).toHaveBeenCalledExactlyOnceWith("node"));
    await preview();
    click("查看 AI 配置");
    await waitFor(() => expect(openAi).toHaveBeenCalledExactlyOnceWith(directory));
    await preview();
    click("查看本机容器");
    await waitFor(() => expect(navigate).toHaveBeenCalledExactlyOnceWith("docker"));
    expect(calls()).toEqual(Array(4).fill("project_readiness"));
  });
  it("打开和预览均不探测 npm，单独批准时只发送一次计划 ID，完成后不能重放", async () => {
    render(<ProjectReadiness directory={directory} active dirty={false} />);
    await preview();
    expect(calls()).toEqual(["project_readiness", "project_readiness"]);
    click("核对 npm 依赖");
    const install = await dialog().findByRole("button", { name: "确认下载并安装" });
    expect(invoke).toHaveBeenLastCalledWith("project_npm_plan", { path: directory });
    for (const text of [
      /registry.npmjs.org/,
      /ignore-scripts/,
      /prepare/,
      /22\.1\.0 · npm 10\.8\.0/,
    ])
      expect(dialog().getByText(text)).toBeTruthy();
    fireEvent.click(install);
    await dialog().findByText(/已创建 node_modules/);
    expect(invoke).toHaveBeenLastCalledWith("project_npm_execute", { planId: plan.planId });
    expect(dialog().queryByText("确认下载并安装")).toBeNull();
    current = {
      ...payload,
      direct: [{ name: "vite", locked: "7.1.0", installed: "7.1.0" }],
      decision: { kind: "matched" },
    };
    click("重新核对");
    await dialog().findByText(/保留现有目录/);
    expect(dialog().queryByText("确认下载并安装")).toBeNull();
    expect(calls().filter((x) => x === "project_npm_execute")).toHaveLength(1);
    click("返回预览");
    expect(await dialog().findByText(/本次核对的直接依赖版本一致/)).toBeTruthy();
    click("重新预览");
    expect(await dialog().findByText(/核对项目的直接依赖/)).toBeTruthy();
  });
  it("草稿阻止安装，返回预览释放一次性计划，已有目录仅显示差异", async () => {
    render(<ProjectReadiness directory={directory} active dirty />);
    const install = await review();
    expect(install.hasAttribute("disabled")).toBe(true);
    fireEvent.click(install);
    click("返回预览");
    await waitFor(() =>
      expect(invoke).toHaveBeenCalledWith("operation_cancel", { id: plan.planId }),
    );
    current = {
      ...payload,
      direct: [{ name: "vite", locked: "7.1.0", installed: "6.9.0" }],
      decision: { kind: "preserve" },
    };
    await dialog().findByText("核对 npm 依赖");
    click("核对 npm 依赖");
    await dialog().findByText("6.9.0");
    expect(dialog().queryByText("确认下载并安装")).toBeNull();
    expect(calls()).not.toContain("project_npm_execute");
  });
  it("停用开发环境后不会开放 npm 入口", async () => {
    enabled = { ...allModules, development: false };
    render(
      <Modules.Provider value={{ enabled }}>
        <ProjectReadiness directory={directory} active dirty={false} />
      </Modules.Provider>,
    );
    fireEvent.click(await screen.findByRole("button", { name: "准备开发" }));
    await dialog().findByText("package-lock.json");
    expect(screen.queryByRole("button", { name: "核对 npm 依赖" })).toBeNull();
    expect(calls()).toEqual(["project_readiness", "project_readiness"]);
  });
  it("安装中等待取消结果，失败后只可重新核对", async () => {
    render(<ProjectReadiness directory={directory} active dirty={false} />);
    const install = await review();
    let fail!: (reason: string) => void;
    vi.mocked(invoke).mockReturnValueOnce(
      new Promise((_, reject) => {
        fail = reject;
      }),
    );
    fireEvent.click(install);
    fireEvent.keyDown(document, { key: "Escape" });
    click("取消安装");
    await dialog().findByText(/等待进程退出/);
    expect(invoke).toHaveBeenLastCalledWith("operation_cancel", { id: plan.planId });
    expect(dialog().queryByRole("button", { name: "返回预览" })).toBeNull();
    await act(async () => fail("任务已取消"));
    expect((await dialog().findByRole("alert")).textContent).toContain("已取消");
    expect(dialog().queryByText("确认下载并安装")).toBeNull();
    current = { ...payload, decision: { kind: "blocked", reason: "没有合适的本机版本" } };
    click("重新核对");
    await dialog().findByText("没有合适的本机版本");
    expect(dialog().queryByText("确认下载并安装")).toBeNull();
  });
  it("忽略已关闭页面返回的旧批准", async () => {
    render(<ProjectReadiness directory={directory} active dirty={false} />);
    await preview();
    let finish!: (p: NpmPreview) => void;
    vi.mocked(invoke).mockReturnValueOnce(
      new Promise((resolve) => {
        finish = resolve;
      }),
    );
    click("核对 npm 依赖");
    await waitFor(() => expect(calls()).toContain("project_npm_plan"));
    click("关闭");
    await act(async () => finish(payload));
    expect(invoke).toHaveBeenCalledWith("operation_cancel", { id: plan.planId });
    expect(calls()).not.toContain("project_npm_execute");
  });
  it("拒绝错目录、旧计划、矛盾结果与错误任务回执", async () => {
    for (const item of [
      { projectDirectory: "/elsewhere" },
      { decision: { ...plan, expiresAt: 1 } },
      { decision: { kind: "matched" } },
      { direct: [{ ...payload.direct[0], installed: "7.0.0" }] },
      { direct: [] },
    ]) {
      vi.mocked(invoke).mockResolvedValueOnce({ ...payload, ...item });
      await expect(npmPreview(directory)).rejects.toThrow("重新核对");
    }
    await expect(installNpm({ ...plan, expiresAt: 1 })).rejects.toThrow("已过期");
    expect(calls()).not.toContain("project_npm_execute");
    for (const diff of [
      { action: "install" },
      { id: "wrong" },
      { status: "cancelled" },
      { steps: [] },
    ]) {
      vi.mocked(invoke).mockResolvedValueOnce({ ...verified, ...diff });
      await expect(installNpm(plan)).rejects.toThrow("未能确认");
    }
  });
});
