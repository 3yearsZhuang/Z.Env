// @vitest-environment jsdom
import { StrictMode } from "react";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { invoke } from "@tauri-apps/api/core";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import node from "../../fixtures/inventory/contract-v1.json";
import python from "../../fixtures/python-inventory/contract-v1.json";
import type { InventorySnapshot } from "../api/inventory";
import { allModules, Modules } from "../lib/modules";
import DoctorPanel from "./DoctorPanel";
import NodeInventoryPanel from "./NodeInventoryPanel";
import PythonInventoryPanel from "./PythonInventoryPanel";
import OperationPlanDialog from "./OperationPlanDialog";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));

function sample(tool: "node" | "python", requestId: string): InventorySnapshot {
  const snapshot = structuredClone(
    tool === "python" ? python : node.expectedSnapshot,
  ) as InventorySnapshot;
  snapshot.requestId = requestId;
  snapshot.observedAt = Date.now();
  snapshot.providers.forEach((p) => {
    p.observedAt = snapshot.observedAt;
  });
  if (tool === "python") {
    snapshot.installations[1] = JSON.parse(
      JSON.stringify(snapshot.installations[1]).replace(/3\.12\.9/g, "3.13.8"),
    );
  } else {
    const item = snapshot.installations[1];
    item.architecture = "arm64";
    item.installationId = item.installationId.replace("6:x86_64;", "5:arm64;");
  }
  return snapshot;
}

const calls = () => vi.mocked(invoke).mock.calls.map(([cmd]) => cmd);
const button = (name: string) => screen.getByRole("button", { name });
const click = (name: string) => fireEvent.click(button(name));
function doctor(active = true, development = true, preview = false) {
  return (
    <Modules.Provider value={{ enabled: { ...allModules, development }, preview }}>
      <DoctorPanel active={active} />
    </Modules.Provider>
  );
}

beforeEach(() => {
  vi.resetAllMocks();
  vi.mocked(invoke).mockImplementation(async (cmd, args) => {
    if (cmd === "doctor_run") return [];
    if (cmd === "inventory_cancel") return true;
    if (cmd === "inventory_snapshot") {
      const { toolId, requestId } = args as { toolId?: "python"; requestId: string };
      return sample(toolId ?? "node", requestId);
    }
    if (cmd === "operation_bindings") {
      const item = node.expectedSnapshot.installations[0];
      return [
        {
          ...item,
          state: "bound",
          bindingId: "b",
          scope: "project",
          configurationPath: "/fixture/node.toml",
        },
      ];
    }
    if (cmd === "python_bindings") return [];
    if (cmd === "operation_plan_v2") throw new Error("仅验证预览入口");
    throw new Error("不应调用 " + cmd);
  });
});
afterEach(async () => {
  cleanup();
  await new Promise((resolve) => setTimeout(resolve, 1));
});

it("体检只有主动点选才读取清单，按真实路径列出绑定，切换工具不保留旧结果", async () => {
  const { rerender } = render(<StrictMode>{doctor()}</StrictMode>);
  await waitFor(() => expect(calls()).toEqual(["doctor_run"]));
  click("核对 Node.js");
  expect(await screen.findByText("项目绑定：/fixture/node.toml")).toBeTruthy();
  const review = within(screen.getByRole("region", { name: "重复安装核对" }));
  expect(review.getByText(/Node.js 22.11.0 · arm64 · 2 个路径/)).toBeTruthy();
  expect(review.getByText(/PATH 也指向/)).toBeTruthy();
  expect(review.getByText(/仍可能被外部项目引用/)).toBeTruthy();
  expect(review.getByText(/暂不能估算/)).toBeTruthy();
  expect(review.queryByRole("button", { name: /删除|合并|卸载|改绑定/ })).toBeNull();
  click("核对 Python");
  expect(await screen.findByText(/Python 3.13.8 · arm64 · 2 个路径/)).toBeTruthy();
  expect(screen.queryByText(/node.toml/)).toBeNull();
  await waitFor(() =>
    expect(calls()).toEqual([
      "doctor_run",
      "inventory_snapshot",
      "operation_bindings",
      "inventory_snapshot",
      "python_bindings",
    ]),
  );
  rerender(doctor(false));
  expect(screen.queryByRole("region", { name: "重复安装核对" })).toBeNull();
  rerender(doctor(true));
  await waitFor(() => expect(calls().filter((c) => c === "doctor_run")).toHaveLength(2));
  expect(calls().filter((c) => c === "inventory_snapshot")).toHaveLength(2);
  expect(screen.queryByText(/2 个路径/)).toBeNull();
});

it("模块停用、页面隐藏和浏览器示例都不会启动核对", async () => {
  const { rerender } = render(doctor(true, false));
  for (const state of [doctor(true, false), doctor(false), doctor(true, true, true)]) {
    rerender(state);
    expect(screen.queryByRole("button", { name: "核对 Node.js" })).toBeNull();
  }
  await act(async () => {});
  expect(calls().every((c) => c === "doctor_run")).toBe(true);
});

it("停用时取消未完成的扫描，并丢弃晚到的结果和绑定请求", async () => {
  const { rerender } = render(doctor());
  await waitFor(() => expect(calls()).toEqual(["doctor_run"]));
  let finish!: () => void;
  vi.mocked(invoke).mockImplementationOnce(
    (_, args) =>
      new Promise((resolve) => {
        finish = () => resolve(sample("node", (args as { requestId: string }).requestId));
      }),
  );
  click("核对 Node.js");
  await waitFor(() => expect(calls()).toContain("inventory_snapshot"));
  rerender(doctor(true, false));
  await waitFor(() => expect(calls()).toContain("inventory_cancel"));
  await act(async () => finish());
  rerender(doctor());
  expect(screen.queryByText(/2 个路径/)).toBeNull();
  expect(calls()).not.toContain("operation_bindings");
});

it("读取绑定失败时保留来源信息，不推断没有引用", async () => {
  render(doctor());
  await waitFor(() => expect(calls()).toEqual(["doctor_run"]));
  vi.mocked(invoke)
    .mockImplementationOnce(async (_, args) =>
      sample("python", (args as { requestId: string }).requestId),
    )
    .mockRejectedValueOnce(new Error("拒绝读取"));
  click("核对 Python");
  expect(await screen.findByText(/无法读取绑定记录/)).toBeTruthy();
  expect(screen.queryByText(/未匹配到/)).toBeNull();
  expect(screen.getByText(/Python 3.13.8 · arm64 · 2 个路径/)).toBeTruthy();
});

it.each([
  ["node", "预览 Node 计划", "Node 精确版本", "22.11.0"],
  ["python", "预览 Python 安装计划", "Python 精确版本", "3.13.8"],
] as const)(
  "%s 实际清单入口：已选版本允许返回，仍能继续原始预览，绝不自动执行",
  async (tool, title, input, version) => {
    render(
      tool === "node" ? (
        <NodeInventoryPanel active />
      ) : (
        <PythonInventoryPanel active focusRequest={0} refreshRequest={0} onReadState={vi.fn()} />
      ),
    );
    await waitFor(() => expect(button(title)).toHaveProperty("disabled", false));
    click(title);
    const field = await screen.findByLabelText(input);
    fireEvent.change(field, { target: { value: version } });
    expect(await screen.findByRole("region", { name: "已有版本核对" })).toBeTruthy();
    expect(screen.getByText(/继续安装仍按原计划预览/)).toBeTruthy();
    if (tool === "python") expect(screen.getByText(/同一来源已验证/)).toBeTruthy();
    else expect(screen.getByText(/版本号相同不代表可以替代/)).toBeTruthy();
    fireEvent.change(field, { target: { value: tool === "node" ? "20.0.0" : "3.9.1" } });
    expect(screen.queryByRole("region", { name: "已有版本核对" })).toBeNull();
    fireEvent.change(field, { target: { value: version } });
    click("返回清单，先不安装");
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(calls()).not.toContain("operation_plan_v2");
    click(title);
    fireEvent.change(await screen.findByLabelText(input), { target: { value: version } });
    click("生成预览");
    await waitFor(() => expect(calls()).toContain("operation_plan_v2"));
    expect(
      vi.mocked(invoke).mock.calls.find(([cmd]) => cmd === "operation_plan_v2")?.[1],
    ).toMatchObject({
      request: {
        subject: { toolId: tool },
        request: { intent: { action: "install", providerId: "mise", version } },
      },
    });
    expect(
      calls().every((c) =>
        ["inventory_snapshot", "python_bindings", "operation_plan_v2"].includes(c),
      ),
    ).toBe(true);
  },
);

it("不把过期、跨请求或 Homebrew 渠道预览当作确切安装匹配", async () => {
  const props = {
    snapshotRequestId: "current",
    installationId: null,
    onClose: vi.fn(),
    onFinished: vi.fn(),
  };
  const snapshot = sample("node", "different");
  const { rerender } = render(<OperationPlanDialog {...props} reviewSnapshot={snapshot} />);
  fireEvent.change(await screen.findByLabelText("Node 精确版本"), { target: { value: "22.11.0" } });
  expect(screen.queryByRole("region", { name: "已有版本核对" })).toBeNull();
  rerender(
    <OperationPlanDialog
      {...props}
      reviewSnapshot={{ ...snapshot, requestId: "current", observedAt: 1 }}
    />,
  );
  expect(screen.getByText(/本次清单已过期/)).toBeTruthy();
  rerender(
    <OperationPlanDialog {...props} reviewSnapshot={{ ...snapshot, requestId: "current" }} />,
  );
  expect(screen.getByRole("region", { name: "已有版本核对" })).toBeTruthy();
  const channel = screen
    .getAllByRole("combobox")
    .find((s) => s.querySelector('option[value="brew"]'))!;
  fireEvent.change(channel, { target: { value: "brew" } });
  expect(screen.queryByRole("region", { name: "已有版本核对" })).toBeNull();
  expect(calls()).toEqual([]);
});
