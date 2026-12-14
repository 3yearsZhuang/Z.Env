import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { copyFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

function fixture(t) {
  const root = mkdtempSync(join(tmpdir(), "zenv-docs-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const script = join(root, "scripts/check-docs.mjs");
  mkdirSync(dirname(script));
  copyFileSync(new URL("./check-docs.mjs", import.meta.url), script);
  const put = (name, body) => {
    const path = join(root, name);
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, body);
  };
  return { put, check: () => spawnSync(process.execPath, [script], { encoding: "utf8" }) };
}

test("checks Chinese, encoded and duplicate anchors plus HTML assets", (t) => {
  const { put, check } = fixture(t);
  put("README.md", [
    "# 快速 开始",
    '<a href="#快速-开始">开始</a>',
    '<img src="public/icon.svg">',
    "[说明](docs/how.md#%E5%87%86%E5%A4%87-ide-1)",
  ].join("\n"));
  put("docs/how.md", "# 准备 IDE\n# 准备 IDE\n");
  put("public/icon.svg", "<svg/>");
  const result = check();
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /3 个相对链接/);
});

test("does not hide real breaks or inspect local tooling and fenced examples", (t) => {
  const { put, check } = fixture(t);
  put(".dsh/tools/README.md", "[本地预览](missing.png)");
  put("README.md", [
    "# 项目",
    '~~~md',
    '<img src="./ignored.png">',
    '```',
    '[示例](missing-example.md)',
    '~~~',
    '[坏锚点](#旧标题)',
    '<a href="./missing.md">坏路径</a>',
  ].join("\n"));
  const result = check();
  assert.equal(result.status, 1);
  assert.match(result.stderr, /2 个断链/);
  assert.match(result.stderr, /README\.md -> #旧标题/);
  assert.match(result.stderr, /README\.md -> \.\/missing\.md/);
  assert.doesNotMatch(result.stderr, /\.dsh|ignored|example/);
});
