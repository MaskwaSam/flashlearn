import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { pathToFileURL } from "node:url";
import { isMainModule } from "../src/is-main.js";

test("recognizes an entry point whose path contains spaces", () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "flashlearn main "));
  const entryPath = path.join(directory, "server entry.js");
  fs.writeFileSync(entryPath, "", "utf8");

  assert.equal(isMainModule(pathToFileURL(entryPath).href, entryPath), true);
});

test("recognizes an entry point reached through a symlink", () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "flashlearn-main-"));
  const realPath = path.join(directory, "server.js");
  const symlinkPath = path.join(directory, "server-link.js");
  fs.writeFileSync(realPath, "", "utf8");
  fs.symlinkSync(realPath, symlinkPath);

  assert.equal(isMainModule(pathToFileURL(realPath).href, symlinkPath), true);
});

test("rejects a different entry point and invalid input", () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "flashlearn-main-"));
  const modulePath = path.join(directory, "module.js");
  const entryPath = path.join(directory, "entry.js");
  fs.writeFileSync(modulePath, "", "utf8");
  fs.writeFileSync(entryPath, "", "utf8");

  assert.equal(isMainModule(pathToFileURL(modulePath).href, entryPath), false);
  assert.equal(isMainModule("not a file URL", entryPath), false);
  assert.equal(isMainModule(pathToFileURL(modulePath).href, null), false);
});
