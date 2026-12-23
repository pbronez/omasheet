// The WebAssembly engine on a thread of its own, so a long edit doesn't freeze
// the page.
import { Book, initSync } from "../wasm/omasheet_web.js";

let book: Book | undefined;
self.onmessage = ({ data }: MessageEvent<{ id: number; open?: { wasm?: BufferSource; text: string }; request?: string }>) => {
  try {
    if (data.open) {
      if (data.open.wasm) initSync({ module: data.open.wasm });
      book?.free();
      book = new Book(data.open.text);
      return self.postMessage({ id: data.id, answer: "" });
    }
    self.postMessage({ id: data.id, answer: book!.call(data.request!) });
  } catch (e) {
    self.postMessage({ id: data.id, error: String(e) });
  }
};
