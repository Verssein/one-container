import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { Saved } from "./decide.ts";
import type { Store } from "./switch.ts";

/** One small file. It is replaced in one step, so a crash leaves the old version or the new one. */
export function fileStore(directory: string): Store {
  mkdirSync(directory, { recursive: true });
  const path = join(directory, "switch.json");
  return {
    load: () => (existsSync(path) ? (JSON.parse(readFileSync(path, "utf8")) as Saved) : null),
    save(saved) {
      writeFileSync(`${path}.new`, JSON.stringify(saved), { flush: true });
      renameSync(`${path}.new`, path);
    },
  };
}
