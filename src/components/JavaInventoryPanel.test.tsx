// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { InventorySnapshot } from "../api/inventory";
import { useInventory, type InventoryState } from "../lib/useInventory";
import JavaInventoryPanel from "./JavaInventoryPanel";

vi.mock("../lib/useInventory", () => ({ useInventory: vi.fn() }));

const snapshot: InventorySnapshot = {
  schemaVersion: 1,
  requestId: "java-fixture",
  observedAt: 1_792_339_200_000,
  tools: [
    {
      toolId: "java",
      displayName: "Java",
      aliases: [],
      executableNames: ["java", "javac"],
    },
  ],
  providers: (["mise", "brew", "path"] as const).map((providerId) => ({
    providerId,
    status: "ok" as const,
    observedAt: 1_792_339_200_000,
    stale: false,
    coverage: { toolIds: ["java"], complete: true, truncated: false },
    error: null,
  })),
  installations: [
    {
      installationId: "java-mise-27",
      providerPackage: {
        providerId: "mise",
        packageId: "java",
        kind: "runtime",
        platform: "macos",
      },
      toolId: "java",
      locator: "/fixture/mise/installs/java/openjdk-27.0.0",
      executablePath: "/fixture/mise/installs/java/openjdk-27.0.0/bin/java",
      canonicalExecutablePath: "/fixture/mise/installs/java/openjdk-27.0.0/bin/java",
      version: "27",
      architecture: "arm64",
      health: "healthy",
      ownership: "observed",
      evidence: [{ kind: "javaInstallDirectory", path: null, detail: "仅观察来源目录" }],
      stale: false,
    },
    {
      installationId: "java-path",
      providerPackage: {
        providerId: "path",
        packageId: "java",
        kind: "executable",
        platform: "macos",
      },
      toolId: "java",
      locator: "/usr/bin/java",
      executablePath: "/usr/bin/java",
      canonicalExecutablePath: null,
      version: null,
      architecture: null,
      health: "unverified",
      ownership: "observed",
      evidence: [{ kind: "javaPathFile", path: "/usr/bin/java", detail: "未执行" }],
      stale: false,
    },
  ],
  aliases: [],
};

let state: InventoryState;
const props = { active: true, focusRequest: 0, refreshRequest: 0, onReadState: vi.fn() };

beforeEach(() => {
  vi.resetAllMocks();
  state = {
    snapshot: structuredClone(snapshot),
    loading: false,
    waiting: false,
    cancelling: false,
    error: null,
    ready: true,
    refresh: vi.fn(async () => undefined),
    cancel: vi.fn(async () => undefined),
  };
  vi.mocked(useInventory).mockImplementation(() => state);
});

afterEach(cleanup);

it("Java 只读扫描三类来源，不提供安装、卸载、绑定或计划入口", () => {
  render(<JavaInventoryPanel {...props} />);
  expect(useInventory).toHaveBeenCalledWith(true, "java");
  expect(screen.getByRole("region", { name: "mise Java 来源" })).toBeTruthy();
  expect(screen.getByRole("region", { name: "Homebrew Java 来源" })).toBeTruthy();
  expect(screen.getByRole("region", { name: "PATH Java 来源" })).toBeTruthy();
  expect(screen.getByText("2 条来源记录 · 1 条通过隔离探针")).toBeTruthy();
  expect(screen.getByText("27")).toBeTruthy();
  expect(screen.getByText("版本未知")).toBeTruthy();

  // 只读边界：不得出现任何变更或计划入口。
  expect(screen.queryByRole("button", { name: /预览/ })).toBeNull();
  expect(screen.queryByRole("button", { name: /安装/ })).toBeNull();
  expect(screen.queryByRole("button", { name: /卸载/ })).toBeNull();
  expect(screen.queryByRole("button", { name: /绑定/ })).toBeNull();
  expect(screen.getByText(/Java 本轮只提供 mise、Homebrew 与 PATH 的只读来源扫描/)).toBeTruthy();

  fireEvent.click(screen.getByRole("button", { name: "刷新 Homebrew Java 来源" }));
  expect(state.refresh).toHaveBeenCalledWith("brew");
});

it("来源读取失败时保留上次记录并明确标注未完成", () => {
  state = { ...state, error: "读取失败", ready: false };
  render(<JavaInventoryPanel {...props} />);
  expect(screen.getByRole("alert").textContent).toContain("Java 来源读取失败：读取失败");
  expect(screen.getAllByText("待重新核对").length).toBe(3);
  expect(screen.getByText(/当前状态待核对/)).toBeTruthy();
});

it("来源未完整确认时不把空清单说成未安装", () => {
  state = {
    ...state,
    snapshot: {
      ...structuredClone(snapshot),
      installations: [],
      providers: [
        {
          providerId: "mise",
          status: "unsupported",
          observedAt: 1_792_339_200_000,
          stale: false,
          coverage: { toolIds: ["java"], complete: false, truncated: false },
          error: null,
        },
      ],
    },
  };
  render(<JavaInventoryPanel {...props} />);
  expect(screen.getByText("尚无 Java 安装记录；来源未完整确认，不能判定未安装。")).toBeTruthy();
});
