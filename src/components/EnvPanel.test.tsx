// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { envCenterRemove, envCenterSet, type EnvCenterSnapshot } from "../api";
import EnvPanel from "./EnvPanel";
import { confirmWrite } from "../lib/confirm";
vi.mock("../lib/confirm", () => ({ confirmWrite: vi.fn() }));

vi.mock("../api", () => ({
  envCenterSet: vi.fn(),
  envCenterRemove: vi.fn(),
  errorMessage: (error: unknown) => (error instanceof Error ? error.message : String(error)),
}));

const snap: EnvCenterSnapshot = {
  revision: "test",
  configPath: "/Users/me/.config/mise/config.toml",
  exists: true,
  entries: [
    { key: "HTTP_PROXY", value: "http://127.0.0.1:7890", kind: "simple" },
    { key: "PATH_EXTRA", value: "a\nb", kind: "complex" },
  ],
  conflicts: [],
  systemEnv: [
    { key: "HOME", value: "/Users/me" },
    { key: "SHELL", value: "/bin/zsh" },
  ],
};

beforeEach(() => {
  vi.resetAllMocks();
  vi.mocked(confirmWrite).mockResolvedValue(true);
  vi.mocked(envCenterSet).mockResolvedValue("已写入");
  vi.mocked(envCenterRemove).mockResolvedValue("已移除");
});

afterEach(cleanup);

describe("EnvPanel", () => {
  it("简单值可编辑删除，高级值只读标记", () => {
    render(<EnvPanel snap={snap} reload={vi.fn()} />);
    expect(screen.getByText("高级值")).toBeTruthy();
    // 两个条目里只有 simple 的那条带操作按钮
    expect(screen.getAllByRole("button", { name: "编辑" })).toHaveLength(1);
    expect(screen.getAllByRole("button", { name: "删除" })).toHaveLength(1);
    expect(screen.getByText(/config\.toml/)).toBeTruthy();
  });

  it("新增变量写入成功后清空输入并刷新快照", async () => {
    const reload = vi.fn();
    render(<EnvPanel snap={snap} reload={reload} />);

    fireEvent.change(screen.getByPlaceholderText("变量名（如 HTTP_PROXY）"), {
      target: { value: "NODE_OPTIONS" },
    });
    fireEvent.change(screen.getByPlaceholderText("值"), {
      target: { value: "--max-old-space-size=4096" },
    });
    fireEvent.click(screen.getByRole("button", { name: "添加" }));

    await waitFor(() =>
      expect(envCenterSet).toHaveBeenCalledWith(
        "NODE_OPTIONS",
        "--max-old-space-size=4096",
        snap.revision,
      ),
    );
    expect(reload).toHaveBeenCalledTimes(1);
    expect(screen.getByText("已写入")).toBeTruthy();
    expect(screen.getByPlaceholderText("变量名（如 HTTP_PROXY）")).toHaveProperty("value", "");
  });

  it("写入失败时用警告提示条展示原因且不清空输入", async () => {
    vi.mocked(envCenterSet).mockRejectedValueOnce(new Error("配置被外部修改"));
    render(<EnvPanel snap={snap} reload={vi.fn()} />);

    fireEvent.change(screen.getByPlaceholderText("变量名（如 HTTP_PROXY）"), {
      target: { value: "FOO" },
    });
    fireEvent.click(screen.getByRole("button", { name: "添加" }));

    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain("配置被外部修改");
    // 关闭入口是真正的按钮
    fireEvent.click(screen.getByRole("button", { name: "关闭警告提示" }));
    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.getByPlaceholderText("变量名（如 HTTP_PROXY）")).toHaveProperty("value", "FOO");
  });

  it("删除条目调用后端并刷新", async () => {
    const reload = vi.fn();
    render(<EnvPanel snap={snap} reload={reload} />);
    fireEvent.click(screen.getByRole("button", { name: "删除" }));
    await waitFor(() => expect(envCenterRemove).toHaveBeenCalledWith("HTTP_PROXY", snap.revision));
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it("刷新产生新版本时不能把旧草稿写回，允许放弃并重新编辑", () => {
    const view = render(<EnvPanel snap={snap} reload={vi.fn()} />);
    fireEvent.click(screen.getByRole("button", { name: "编辑" }));
    fireEvent.change(screen.getByLabelText("修改 HTTP_PROXY"), { target: { value: "draft" } });
    view.rerender(<EnvPanel snap={{ ...snap, revision: "next" }} reload={vi.fn()} />);
    expect(screen.getByRole("button", { name: "保存" })).toHaveProperty("disabled", true);
    fireEvent.keyDown(screen.getByLabelText("修改 HTTP_PROXY"), { key: "Enter" });
    expect(envCenterSet).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "结束本次编辑" }));
    expect(screen.getByRole("button", { name: "编辑" })).toHaveProperty("disabled", false);
  });

  it("删除取消不写入，添加同名变量也不覆盖原有配置", async () => {
    vi.mocked(confirmWrite).mockResolvedValueOnce(false);
    render(<EnvPanel snap={snap} reload={vi.fn()} />);
    fireEvent.click(screen.getByRole("button", { name: "删除" }));
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "删除" })).toHaveProperty("disabled", false),
    );
    expect(confirmWrite).toHaveBeenCalledTimes(1);
    expect(envCenterRemove).not.toHaveBeenCalled();
    fireEvent.change(screen.getByLabelText("变量名"), { target: { value: " HTTP_PROXY " } });
    expect(screen.getByRole("button", { name: "添加" })).toHaveProperty("disabled", true);
    expect(envCenterSet).not.toHaveBeenCalled();
  });

  it("读取失败时只能重试，不能基于旧值写入", () => {
    const reload = vi.fn();
    render(<EnvPanel snap={snap} reload={reload} readError="权限不足" />);
    expect(screen.getByRole("alert").textContent).toContain("权限不足");
    expect(screen.getByRole("button", { name: "编辑" })).toHaveProperty("disabled", true);
    fireEvent.click(screen.getByRole("button", { name: "重试" }));
    expect(reload).toHaveBeenCalledOnce();
  });

  it("默认停在全局变量，切到应用进程变量后可搜索过滤", () => {
    render(<EnvPanel snap={snap} reload={vi.fn()} />);
    expect(screen.queryByText("/bin/zsh")).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: /应用进程变量/ }));
    expect(screen.getByText("/bin/zsh")).toBeTruthy();

    fireEvent.change(screen.getByPlaceholderText("搜索变量名或值…"), { target: { value: "home" } });
    expect(screen.getByText("/Users/me")).toBeTruthy();
    expect(screen.queryByText("/bin/zsh")).toBeNull();

    // 切回全局变量后进程变量区整体卸载
    fireEvent.click(screen.getByRole("button", { name: /全局环境变量/ }));
    expect(screen.queryByText("/Users/me")).toBeNull();
  });
});

it("locates the exact visible conflict key without editing or refreshing", () => {
  const snapshot = {
    ...snap,
    conflicts: [{ key: "HTTP_PROXY", miseValue: "sample A", systemValue: "sample B" }],
  };
  const reload = vi.fn();
  const tree = (revision: string, hidden = false) => (
    <div hidden={hidden}>
      <EnvPanel snap={{ ...snapshot, revision }} reload={reload} />
    </div>
  );
  const panel = render(tree("one"));
  fireEvent.click(screen.getByText(/1 个变量与系统同名/));
  const control = screen.getByRole<HTMLButtonElement>("button", {
    name: "定位全局变量 HTTP_PROXY",
  });
  const target = screen
    .getAllByText("HTTP_PROXY")
    .find((node) => node.parentElement?.tagName === "DT")!;
  const eventProp = Object.keys(control).find((key) => key.startsWith("__reactProps$"))!;
  const old = (
    Reflect.get(control, eventProp) as {
      onClick: (event: { currentTarget: HTMLButtonElement }) => void;
    }
  ).onClick;
  fireEvent.click(control);
  expect(document.activeElement).toBe(target);
  const details = control.closest("details")!;
  expect(details.open).toBe(true);
  details.open = false;
  const field = screen.getByRole("textbox", { name: "变量名" });
  field.focus();
  act(() => old({ currentTarget: control }));
  expect(document.activeElement).toBe(field);

  panel.rerender(tree("two"));
  const input = screen.getByRole("textbox", { name: "变量名" });
  input.focus();
  act(() => old({ currentTarget: control }));
  expect(document.activeElement).toBe(input);
  const newer = screen.getByRole<HTMLButtonElement>("button", { name: "定位全局变量 HTTP_PROXY" });
  panel.rerender(tree("two", true));
  fireEvent.click(newer);
  expect(document.activeElement).not.toBe(target);
  expect(reload).not.toHaveBeenCalled();
  expect(envCenterSet).not.toHaveBeenCalled();
  expect(envCenterRemove).not.toHaveBeenCalled();
  expect(confirmWrite).not.toHaveBeenCalled();
});
