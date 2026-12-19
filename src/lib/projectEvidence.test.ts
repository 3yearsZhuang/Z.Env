// @vitest-environment jsdom
import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { evidenceWindow, useExpiredEvidence } from "./projectEvidence";

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

it("按较早的清单时间撤销预览，完成回执独立计时", () => {
  vi.useFakeTimers();
  const start = Date.now();
  const preview = evidenceWindow(start, start - 100_000);
  const { result, rerender } = renderHook((window) => useExpiredEvidence(window), {
    initialProps: preview,
  });
  expect(result.current).toBe(false);
  act(() => {
    vi.advanceTimersByTime(20_000);
  });
  expect(result.current).toBe(true);
  const receipt = evidenceWindow();
  rerender(receipt);
  expect(result.current).toBe(false);
  act(() => {
    vi.advanceTimersByTime(119_999);
  });
  expect(result.current).toBe(false);
  act(() => {
    vi.advanceTimersByTime(1);
  });
  expect(result.current).toBe(true);
});

it("拒绝未来、缺失或回退的时间，恢复时钟不恢复过期预览", () => {
  vi.useFakeTimers();
  const start = Date.now();
  expect(evidenceWindow(start + 1).fresh()).toBe(false);
  expect(evidenceWindow(Number.NaN).fresh()).toBe(false);
  const preview = evidenceWindow(start - 5000);
  vi.setSystemTime(start - 1);
  expect(preview.fresh()).toBe(false);
  vi.setSystemTime(start);
  expect(preview.fresh()).toBe(false);
});
