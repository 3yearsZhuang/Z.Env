// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import MaterialPreview from "./MaterialPreview";

afterEach(cleanup);

describe("MaterialPreview", () => {
  it("是纯视觉样例：渲染侧栏导航与概览卡片，不接任何后端命令", () => {
    const { container } = render(<MaterialPreview />);
    expect(screen.getByText("Z.Env")).toBeTruthy();
    expect(screen.getByRole("button", { name: /系统概览/ })).toBeTruthy();
    expect(screen.getByText("Node 22.23.3")).toBeTruthy();
    expect(container.querySelector(".material")).toBeTruthy();
  });

  it("切换主题只在根节点加 dark 类", () => {
    const { container } = render(<MaterialPreview />);
    const root = container.querySelector(".material")!;
    expect(root.className).not.toContain("dark");
    fireEvent.click(screen.getByRole("button", { name: /深色模式/ }));
    expect(container.querySelector(".material")!.className).toContain("dark");
  });

  it("开关按钮暴露 switch 语义与选中状态", () => {
    render(<MaterialPreview />);
    const toggle = screen.getByRole("switch");
    expect(toggle.getAttribute("aria-checked")).toBe("true");
    fireEvent.click(toggle);
    expect(screen.getByRole("switch").getAttribute("aria-checked")).toBe("false");
  });

  it("状态横幅用线性图标，不再混入装饰性符号", () => {
    const { container } = render(<MaterialPreview />);
    const banners = container.querySelectorAll(".material-banner");
    expect(banners.length).toBe(3);
    for (const banner of Array.from(banners)) {
      expect(banner.querySelector("svg")).toBeTruthy();
      const text = banner.textContent ?? "";
      expect(text).not.toMatch(/[✓⚠✕]/);
    }
  });
});
