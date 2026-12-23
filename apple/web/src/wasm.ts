import worker from "worker-code";
import wasm from "../wasm/omasheet_web_bg.wasm";
import type { Call } from "./backend";

/** The WebAssembly engine, in a worker made from this file alone. */
export class WasmEngine {
  private url = URL.createObjectURL(new Blob([worker], { type: "text/javascript" }));
  private worker = new Worker(this.url);
  private waiting = new Map<number, { resolve(answer: string): void; reject(why: Error): void }>();
  private last = 0;
  private started = false;

  constructor() {
    this.worker.onmessage = ({ data }) => {
      const w = this.waiting.get(data.id);
      this.waiting.delete(data.id);
      if (data.error === undefined) w?.resolve(data.answer); else w?.reject(new Error(data.error));
    };
    // A stopped engine can't be trusted with the file any more.
    this.worker.onerror = e => this.close(e.message || "the engine stopped");
  }
  private send(message: object): Promise<string> {
    const id = ++this.last;
    return new Promise((resolve, reject) => {
      this.waiting.set(id, { resolve, reject });
      this.worker.postMessage({ id, ...message });
    });
  }
  async open(text: string) {
    await this.send({ open: { text, wasm: this.started ? undefined : wasm } });
    this.started = true;
  }
  call: Call = request => this.send({ request });
  close(why = "the workbook was closed") {
    this.worker.terminate();
    URL.revokeObjectURL(this.url);
    for (const w of this.waiting.values()) w.reject(new Error(why));
    this.waiting.clear();
  }
}
