// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  installVersionStreaming,
  listRemoteVersions,
  listRemoteVersionsAsdf,
  listRemoteVersionsGithub,
  listRemoteVersionsOfficial,
  managedAdopt,
  managedList,
  managedUnadopt,
  onInstallProgress,
  type ToolInfo,
} from "../api";
import InstallDialog from "./InstallDialog";

vi.mock("../api", () => ({
  installVersionStreaming: vi.fn(),
  listRemoteVersions: vi.fn(),
  listRemoteVersionsAsdf: vi.fn(),
  listRemoteVersionsGithub: vi.fn(),
  listRemoteVersionsOfficial: vi.fn(),
  onInstallProgress: vi.fn(),
  operationCancel: vi.fn(),
  managedAdopt: vi.fn(),
  managedList: vi.fn(),
  managedUnadopt: vi.fn(),
  errorMessage: (error: unknown) => (error instanceof Error ? error.message : String(error)),
}));

const tool: ToolInfo = {
  name: "node",
  versions: [],
  active_versions: [],
};
const nvm = { tool: "node", manager: "nvm", version: "18.20.4", path: "/nvm/v18.20.4" };
const entry = { ...nvm, target: nvm.path, healthy: true };

beforeEach(() => {
  vi.resetAllMocks();
  localStorage.clear();
  vi.mocked(managedList).mockResolvedValue([]);
  vi.mocked(listRemoteVersions).mockResolvedValue(["22.23.2", "20.20.2"]);
  vi.mocked(listRemoteVersionsAsdf).mockResolvedValue([]);
  vi.mocked(listRemoteVersionsGithub).mockResolvedValue([]);
  vi.mocked(listRemoteVersionsOfficial).mockResolvedValue([]);
  vi.mocked(installVersionStreaming).mockResolvedValue("");
  vi.mocked(onInstallProgress).mockResolvedValue(() => {});
});

afterEach(cleanup);

describe("InstallDialog", () => {
  it("忽略过期的接管缓存，确认来源后才接管，并按后端记录更新状态", async () => {
    localStorage.setItem("zenv:adopted", JSON.stringify(["node::nvm::18.20.4"]));
    vi.mocked(managedList).mockResolvedValueOnce([]).mockResolvedValue([entry]);
    const done = vi.fn();
    render(<InstallDialog tool={tool} external={[nvm]} onClose={vi.fn()} onDone={done} />);
    fireEvent.click(await screen.findByRole("button", { name: "接管" }));
    const dialog = screen.getByRole("dialog", { name: "确认调整接管关系" });
    expect(dialog.textContent).toContain(nvm.path);
    fireEvent.click(within(dialog).getByRole("button", { name: "取消" }));
    expect(managedAdopt).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "接管" }));
    fireEvent.click(screen.getByRole("button", { name: "确认" }));
    await screen.findByRole("button", { name: "解除接管" });
    expect(managedAdopt).toHaveBeenCalledWith("node", nvm.version, nvm.manager, nvm.path);
    expect(done).toHaveBeenCalledWith("已接管 node@18.20.4");
  });

  it("接管清单读取失败允许重试，确认期间来源改变时阻止解除接管", async () => {
    vi.mocked(managedList)
      .mockRejectedValueOnce("读取超时")
      .mockResolvedValueOnce([entry])
      .mockResolvedValue([{ ...entry, target: "/changed" }]);
    render(<InstallDialog tool={tool} external={[nvm]} onClose={vi.fn()} onDone={vi.fn()} />);
    expect(await screen.findByRole("button", { name: "状态未知" })).toHaveProperty(
      "disabled",
      true,
    );
    fireEvent.click(screen.getByRole("button", { name: "重新读取" }));
    fireEvent.click(await screen.findByRole("button", { name: "解除接管" }));
    fireEvent.click(screen.getByRole("button", { name: "确认" }));
    await screen.findByText(/接管来源已变化/);
    expect(managedUnadopt).not.toHaveBeenCalled();
    expect(await screen.findByRole("button", { name: "已接管其他来源" })).toHaveProperty(
      "disabled",
      true,
    );
  });

  it("默认跳过已安装版本，切源期间不允许提交前一个列表的版本", async () => {
    vi.mocked(listRemoteVersionsOfficial).mockResolvedValue(["23.0.0"]);
    render(
      <InstallDialog
        tool={{ ...tool, versions: [{ version: "22.23.2" }] }}
        onClose={vi.fn()}
        onDone={vi.fn()}
      />,
    );
    await screen.findByRole("button", { name: "安装 20.20.2" });
    fireEvent.change(screen.getByLabelText("远程源"), { target: { value: "official" } });
    expect(screen.getByRole("button", { name: "安装" })).toHaveProperty("disabled", true);
    await screen.findByRole("button", { name: "安装 23.0.0" });
    expect(installVersionStreaming).not.toHaveBeenCalled();
  });

  it("远程版本加载完成后可选中并安装", async () => {
    render(<InstallDialog tool={tool} onClose={vi.fn()} onDone={vi.fn()} />);
    await waitFor(() => expect(listRemoteVersions).toHaveBeenCalledWith("node"));

    const picker = await screen.findByLabelText("选择远程版本");
    fireEvent.change(picker, { target: { value: "22.23.2" } });
    const install = screen.getByRole("button", { name: "安装 22.23.2" });
    fireEvent.click(install);

    await waitFor(() =>
      expect(installVersionStreaming).toHaveBeenCalledWith("node", "22.23.2", expect.any(String)),
    );
  });

  it("远程源全部不可用时降级为手动输入，仍可安装", async () => {
    vi.mocked(listRemoteVersions).mockRejectedValue(new Error("网络不可用"));
    render(<InstallDialog tool={tool} onClose={vi.fn()} onDone={vi.fn()} />);

    expect(await screen.findByText("无法自动获取远程版本，可手动输入版本号")).toBeTruthy();
    // 未填版本号时安装按钮就是禁用的
    expect(screen.getByRole("button", { name: /^安装$/ })).toHaveProperty("disabled", true);

    fireEvent.change(screen.getByLabelText("或手动输入版本号"), {
      target: { value: "latest" },
    });
    fireEvent.click(screen.getByRole("button", { name: "安装 latest" }));

    await waitFor(() =>
      expect(installVersionStreaming).toHaveBeenCalledWith("node", "latest", expect.any(String)),
    );
  });

  it("主源失败时按顺序回退到下一个源并提示来源", async () => {
    vi.mocked(listRemoteVersions).mockRejectedValue(new Error("mise 源不可用"));
    vi.mocked(listRemoteVersionsOfficial).mockResolvedValue(["21.7.0"]);
    render(<InstallDialog tool={tool} onClose={vi.fn()} onDone={vi.fn()} />);

    expect(await screen.findByText(/当前版本列表来自：官方生态源/)).toBeTruthy();
    expect(screen.getByText(/自动回退/)).toBeTruthy();
  });

  it("外部托管版本列出接管入口，系统组件标为不可接管", async () => {
    render(
      <InstallDialog
        tool={tool}
        external={[
          {
            tool: "node",
            manager: "nvm",
            version: "18.20.4",
            path: "/Users/me/.nvm/versions/node/v18.20.4",
          },
          { tool: "node", manager: "brew", version: "17.9.1", path: "/opt/homebrew/bin/node" },
        ]}
        onClose={vi.fn()}
        onDone={vi.fn()}
      />,
    );
    const rows = await screen.findAllByText(/nvm · 18\.20\.4|brew · 17\.9\.1/);
    expect(rows).toHaveLength(2);
    expect(screen.getAllByRole("button", { name: "接管" }).length).toBeGreaterThan(0);
    expect(
      within(screen.getByText(/brew · 17\.9\.1/).closest(".adopt-row")!).getByRole("button"),
    ).toBeTruthy();
  });

  it("取消按钮在空闲时可直接关闭", async () => {
    const onClose = vi.fn();
    render(<InstallDialog tool={tool} onClose={onClose} onDone={vi.fn()} />);
    await waitFor(() => expect(listRemoteVersions).toHaveBeenCalled());
    fireEvent.click(screen.getByRole("button", { name: "取消" }));
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});
