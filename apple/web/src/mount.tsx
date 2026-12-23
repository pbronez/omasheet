import * as React from "react";
import { createRoot } from "react-dom/client";
import { Backend, type BookState, type Call } from "./backend";
import { Book, type Command } from "./Book";

/** Puts a workbook in `el`. `call` sends a request to an engine and gives its answer. */
export function mount(el: HTMLElement, call: Call, options: { touch?: boolean; changed?(state: BookState): void } = {}) {
  const root = createRoot(el), book = React.createRef<{ run(command: Command): Promise<void> }>();
  const backend = new Backend(call);
  root.render(
    <Book ref={book} backend={backend} changed={options.changed ?? (() => {})}
      touch={options.touch ?? matchMedia("(pointer: coarse)").matches} />,
  );
  return {
    backend,
    run: (command: Command) => book.current?.run(command) ?? Promise.resolve(),
    unmount: () => root.unmount(),
  };
}
