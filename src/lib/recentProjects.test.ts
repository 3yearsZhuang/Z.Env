// @vitest-environment jsdom
import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, expect, it } from "vitest";
import { projectDirectory, projectName, useRecentProjects } from "./recentProjects";

const key = "zenv:recent-projects";
afterEach(() => {
  cleanup();
  localStorage.clear();
});

it("按完整路径保留最近三个不同项目，移除后不再加载", () => {
  const { result, unmount } = renderHook(() => useRecentProjects(false));
  act(() => {
    for (const path of ["/old", "/work/app", "/work/api", "/private/app", "/work/app"]) {
      result.current.remember(path);
    }
  });
  expect(result.current.paths).toEqual(["/work/app", "/private/app", "/work/api"]);
  act(() => result.current.forget("/private/app"));
  unmount();
  const reloaded = renderHook(() => useRecentProjects(false));
  expect(reloaded.result.current.paths).toEqual(["/work/app", "/work/api"]);
  act(() => reloaded.result.current.paths.forEach(reloaded.result.current.forget));
  expect(localStorage.getItem(key)).toBeNull();
});

it("浏览器演示不读取或覆盖真实目录，损坏的记录不影响启动", () => {
  const raw = JSON.stringify(["/local/project"]);
  localStorage.setItem(key, raw);
  const preview = renderHook(() => useRecentProjects(true));
  expect(preview.result.current.paths).toEqual([]);
  act(() => preview.result.current.remember("/demo"));
  expect(localStorage.getItem(key)).toBe(raw);
  localStorage.setItem(key, "{");
  expect(renderHook(() => useRecentProjects(false)).result.current.paths).toEqual([]);
  localStorage.setItem(key, JSON.stringify(["/a", "/a", " ", null, {}, "/b"]));
  expect(renderHook(() => useRecentProjects(false)).result.current.paths).toEqual(["/a", "/b"]);
});

it("从读取结果获取项目目录，保留盘符和根目录", () => {
  expect(projectDirectory("/mise.toml")).toBe("/");
  expect(projectDirectory("C:\\mise.toml")).toBe("C:\\");
  expect(projectDirectory("D:\\Dev Files\\app\\.mise.toml")).toBe("D:\\Dev Files\\app");
  expect(projectName("D:\\Dev Files\\app\\")).toBe("app");
  expect(projectDirectory("mise.toml")).toBe("");
});
