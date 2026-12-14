import { invoke } from "@tauri-apps/api/core";
import { afterEach, expect, it, vi } from "vitest";
import {
  beginObservation,
  compareRuntime,
  observationLifetime,
  parseObservation,
} from "./projectTargetRuntime";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
afterEach(() => {
  vi.resetAllMocks();
});

const directory = "/work/演示 ' $HOME";
const check = beginObservation("node");
const fields = ["zenv-v1", check.nonce, "node", directory, "/tools/Node 22/bin/node", "22.14.0"];

it("命令只含固定代码和随机标记，不读环境变量、不插入工作目录", () => {
  const next = beginObservation("node");
  expect(next.nonce).toMatch(/^[a-f0-9]{32}$/);
  expect(next.nonce).not.toBe(check.nonce);
  for (const item of [next, beginObservation("python")]) {
    expect(item.command).not.toContain(directory);
    expect(item.command).not.toMatch(/process\.env|os\.environ|[\r\n]/);
    expect(item.command).toContain(item.nonce);
  }
  expect(parseObservation(JSON.stringify(fields) + "\r\n", check, directory)).toEqual({
    executable: fields[4],
    version: fields[5],
  });
});

it("拒绝旧命令、其他工具、变更目录和过期或倒退的时间", () => {
  const line = JSON.stringify(fields);
  expect(() => parseObservation(line, beginObservation("node"), directory)).toThrow("最新命令");
  expect(() => parseObservation(line, { ...check, tool: "python" }, directory)).toThrow("当前工具");
  expect(() => parseObservation(line, check, "/another")).toThrow("工作目录");
  for (const issuedAt of [Date.now() - observationLifetime, Date.now() + 60000])
    expect(() => parseObservation(line, { ...check, issuedAt }, directory)).toThrow("过期");
});

it("不显示日志、超长行、非法版本、控制字符、相对或伪造路径的原文", () => {
  const raw = JSON.stringify(fields);
  for (const line of [
    "PRIVATE_VALUE",
    "x".repeat(16385),
    raw + "\nPRIVATE_VALUE",
    JSON.stringify([...fields, "PRIVATE_VALUE"]),
    JSON.stringify({ message: "PRIVATE_VALUE" }),
    ...["node", "/bad/../bin/node", "/bin/other", "/bad\u202e/bin/node", "/bad\n/bin/node"].map(
      (s) => JSON.stringify([...fields.slice(0, 4), s, fields[5]]),
    ),
    ...["1.2.3; PRIVATE_VALUE", "3.1", "1.2.003", "1.2.3-rc", null].map((s) =>
      JSON.stringify([...fields.slice(0, 5), s]),
    ),
  ]) {
    expect(() => parseObservation(line, check, directory)).toThrow(
      /^请只粘贴本次命令输出的完整一行/,
    );
  }
  expect(invoke).not.toHaveBeenCalled();
});

it("拒绝错位的原生比对、越界声明和伪造的成功结论", async () => {
  const report = {
    projectDirectory: directory,
    tool: "node",
    version: "22.14.0",
    requirements: { state: "supported", declarations: [{ file: ".nvmrc", version: "22" }] },
    verdict: "satisfied",
  };
  for (const patch of [
    { projectDirectory: "/other" },
    { tool: "python" },
    { version: "22.1.0" },
    { verdict: "unknown" },
    ...["unknown", "conflict", "unspecified", "supported"].map((state) => ({
      requirements: { state, declarations: [] },
    })),
    { requirements: { state: "supported", declarations: [{ file: "untrusted", version: "22" }] } },
    {
      requirements: {
        state: "supported",
        declarations: [{ file: ".nvmrc", version: "PRIVATE_VALUE" }],
      },
    },
  ]) {
    vi.mocked(invoke).mockResolvedValueOnce({ ...report, ...patch });
    await expect(compareRuntime(directory, "node", "22.14.0")).rejects.toThrow("无效核对结果");
  }
});
