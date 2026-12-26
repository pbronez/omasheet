// The engine, compiled to WebAssembly: one function that takes JSON and answers
// with JSON. See engine/src/lib.rs.
import { start, type Exports } from "../build/omasheet_obsidian_engine.js";
import type { Results } from "./results.ts";

export interface Setting {
  zone: string;
  point: string;
  group: string;
}

/** The marks of this reader's numbers and their time zone. */
export function setting(locale?: string): Setting {
  const parts = new Intl.NumberFormat(locale).formatToParts(1234567.5);
  const mark = (type: string, or: string) => parts.find((p) => p.type === type)?.value ?? or;
  return {
    zone: new Intl.DateTimeFormat().resolvedOptions().timeZone,
    point: mark("decimal", "."),
    group: mark("group", ","),
  };
}

/** What `running` says while no formula is being calculated. */
const NONE = 0xffffffff;
/** Once this has passed, in ms, a formula that stops the engine makes it give the note up. */
const LONGEST = 4000;

export class Engine {
  private module: WebAssembly.Module;
  private rates: string;
  private setting: Setting;
  private wasm!: Exports;

  constructor(module: WebAssembly.Module, rates: string, set = setting()) {
    this.module = module;
    this.rates = rates;
    this.setting = set;
    this.restart();
  }

  private restart() {
    this.wasm = start(this.module);
    this.call("set_rates", this.rates);
  }

  private call(name: "ask" | "set_rates", text: string): string {
    const { wasm } = this;
    const bytes = new TextEncoder().encode(text);
    const at = wasm.alloc(bytes.length);
    new Uint8Array(wasm.memory.buffer, at, bytes.length).set(bytes);
    const ok = wasm[name](at, bytes.length);
    if (name === "set_rates") return "";
    const said = new TextDecoder().decode(new Uint8Array(wasm.memory.buffer, wasm.out_ptr(), wasm.out_len()));
    if (!ok) throw new Error(said);
    return said;
  }

  /**
   * Calculates a note. `open` says how many rows to give of a sheet, by its
   * name, where that is not the usual number. A formula that uses up the memory
   * stops the module. Then a fresh one leaves that formula out, and only it is
   * a mistake.
   */
  read(text: string, open: Record<string, number> = {}): Results {
    const now = Date.now();
    const stopped: number[] = [];
    for (;;) {
      try {
        return JSON.parse(this.call("ask", JSON.stringify({ read: { text, now, seed: now, open, stopped, ...this.setting } })));
      } catch (e) {
        const at = this.wasm.running() >>> 0;
        this.restart();
        if (at === NONE || stopped.includes(at) || Date.now() - now > LONGEST) throw e;
        stopped.push(at);
      }
    }
  }
}
