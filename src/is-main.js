import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

/**
 * Return whether a module is the program entry point.
 *
 * Node exposes the module as a URL but argv[1] as a filesystem path. Comparing
 * their literal strings breaks when a path contains URL-escaped characters
 * (such as spaces) or when the entry point is reached through a symlink.
 */
export function isMainModule(moduleUrl, entryPath = process.argv[1]) {
  if (!entryPath) {
    return false;
  }

  try {
    const modulePath = fs.realpathSync(fileURLToPath(moduleUrl));
    const resolvedEntryPath = fs.realpathSync(path.resolve(entryPath));
    return modulePath === resolvedEntryPath;
  } catch {
    return false;
  }
}
