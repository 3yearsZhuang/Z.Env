import { invoke } from "@tauri-apps/api/core";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { readGitBaseline } from "./projectLaunch";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
const path = "/work/项目";
const now = 1_780_000_000_000;
const baseline = { kind: "commit", branch: "feat/中文", oid: "abc1".repeat(16) };
const snapshot = { projectDirectory: path, observedAt: now, baseline };

beforeEach(() => {
  vi.spyOn(Date, "now").mockReturnValue(now);
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.resetAllMocks();
});

it("只请求当前目录的 Git 基线，接受分离的 HEAD 和完整 SHA-256", async () => {
  for (const branch of [baseline.branch, null]) {
    const data = { ...snapshot, baseline: { ...baseline, branch } };
    vi.mocked(invoke).mockResolvedValueOnce(data);
    await expect(readGitBaseline(path)).resolves.toEqual(data);
    expect(invoke).toHaveBeenLastCalledWith("project_git_baseline", { path });
  }
});

it("拒绝跨目录、时间不符、附加授权、缺项和不可用的引用", async () => {
  for (const invalid of [
    { projectDirectory: "/other/项目" },
    { observedAt: now - 1 },
    { observedAt: now + 1 },
    { observedAt: NaN },
    { permit: null },
    { baseline: null },
    { baseline: { kind: "unknown", path: "/other" } },
    { baseline: { ...baseline, planId: "launch-1-1" } },
    { baseline: { ...baseline, oid: "abc1abcd" } },
    { baseline: { ...baseline, oid: "0".repeat(40) } },
    ...["feat/../main", "feat/.x", "a.lock", "a@{b", "a\u202Eb", "feat//x", "tmp\\x"].map(
      (branch) => ({ baseline: { ...baseline, branch } }),
    ),
  ]) {
    vi.mocked(invoke).mockResolvedValueOnce({ ...snapshot, ...invalid });
    await expect(readGitBaseline(path)).rejects.toThrow("Git 基线不完整或已过期");
  }
  vi.mocked(invoke).mockResolvedValueOnce(snapshot);
  vi.mocked(Date.now)
    .mockReturnValueOnce(now)
    .mockReturnValueOnce(now + 15_001);
  await expect(readGitBaseline(path)).rejects.toThrow("Git 基线不完整或已过期");
});
