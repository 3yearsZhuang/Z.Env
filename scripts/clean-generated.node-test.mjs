import { test } from "node:test";
import assert from "node:assert/strict";
import {
  mkdtempSync,
  mkdirSync,
  writeFileSync,
  readFileSync,
  existsSync,
  rmSync,
  symlinkSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { execFileSync, spawn } from "node:child_process";
import { cleanGenerated } from "./clean-generated.mjs";

function fixture(t) {
  const root = mkdtempSync(path.join(tmpdir(), "project-clean-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  execFileSync("git", ["init", "-q"], { cwd: root });
  const put = (file) => {
    mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
    writeFileSync(path.join(root, file), "keep");
  };
  return { root, put };
}

test("preview and cleanup preserve dependencies, source and original data", (t) => {
  const { root, put } = fixture(t);
  const outputs = [
    "dist/test",
    "node_modules/.vite/cache",
    "src-tauri/target/debug/deps/lib.rlib",
    "src-tauri/target/x86_64-pc-windows-msvc/release/build/cache",
  ];
  const originals = [
    "src-tauri/target/debug/bundle/App.dmg",
    "src-tauri/target/debug/app",
    "src/source.rs",
    "node_modules/dep/index.js",
    ".env",
    "data/backup.db",
  ];
  for (const file of [...outputs, ...originals]) put(file);
  cleanGenerated({ root, dryRun: true, native: true });
  for (const file of outputs) assert.ok(existsSync(path.join(root, file)), file);
  cleanGenerated({ root, native: true });
  for (const file of outputs) assert.equal(existsSync(path.join(root, file)), false, file);
  for (const file of originals)
    assert.equal(readFileSync(path.join(root, file), "utf8"), "keep", file);
  assert.doesNotThrow(() => cleanGenerated({ root, native: true }));
});

test("tracked and linked outputs fail before deleting any directory", (t) => {
  const { root, put } = fixture(t);
  put("dist/test");
  execFileSync("git", ["add", "-f", "dist/test"], { cwd: root });
  assert.throws(() => cleanGenerated({ root, native: true }), /tracked output/);
  execFileSync("git", ["update-index", "--force-remove", "dist/test"], { cwd: root });
  const output = "dist/test".split("/")[0];
  rmSync(path.join(root, output), { recursive: true });
  put("outside/original");
  symlinkSync(path.join(root, "outside"), path.join(root, output));
  assert.throws(() => cleanGenerated({ root, native: true }), /linked output/);
  assert.ok(existsSync(path.join(root, "outside/original")));
});

test("cleanup rejects outputs held open by another process", async (t) => {
  if (process.platform === "win32") return t.skip("POSIX open-file inspection");
  const { root, put } = fixture(t);
  put("dist/test");
  const child = spawn(process.execPath, [
    "-e",
    'require("node:fs").openSync(process.argv[1], "r"); process.stdout.write("ready"); setInterval(() => {}, 1000);',
    path.join(root, "dist/test"),
  ]);
  t.after(() => child.kill());
  await new Promise((resolve, reject) => {
    child.stdout.once("data", resolve);
    child.once("error", reject);
  });
  assert.throws(() => cleanGenerated({ root, native: true }), /Output is open/);
  assert.ok(existsSync(path.join(root, "dist/test")));
});
