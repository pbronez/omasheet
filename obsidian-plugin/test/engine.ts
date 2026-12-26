// The compiled engine, for the tests that need it.
import { existsSync, readFileSync } from "node:fs";
import type { Engine } from "../src/engine.ts";

const file = (name: string) => new URL(`../build/${name}`, import.meta.url);
const built = ["omasheet_obsidian_engine_bg.wasm", "rates.json"].every((name) => existsSync(file(name)));
export const skip = built ? false : "the engine is not built";

const made = built && (await import("../src/engine.ts"));
const module = built && new WebAssembly.Module(readFileSync(file("omasheet_obsidian_engine_bg.wasm")));

export function engine(): Engine {
  if (!made || !module) throw new Error(String(skip));
  return new made.Engine(module, readFileSync(file("rates.json"), "utf8"), { zone: "America/New_York", point: ".", group: "," });
}

export const block = (source: string, after: string) => "```omx\n" + source + "\n```\n\n" + after + "\n";
