// What the grid asks of an engine. The requests are those of
// ../../engine/src/wire.rs, whichever engine answers.

export interface Column {
  name: string; ty: string; formula: string | null; unit: string | null;
  align: string; width: number; bold: boolean;
}
export interface Sheet { name: string; columns: Column[]; rows: number; readOnly: string | null }
export interface BookState {
  revision: number; sheets: Sheet[]; plots: string[]; problems: string[];
  canUndo: boolean; canRedo: boolean;
}
export interface Cell {
  text: string; source: string; numeric: boolean; formula: boolean;
  error: string | null; warning: string | null; color: number | null;
}
export interface Edited { changed: boolean; state: BookState; milliseconds: number }
export interface RefBox {
  otherSheet: string | null; top: number; left: number; bottom: number; right: number;
  start: number; end: number; replaceable: boolean;
}
export interface PickEdit { text: string; start: number; length: number }
/** Row, then column. */
export type At = [number, number];

export type Call = (request: string) => Promise<string>;

export class Backend {
  constructor(private send: Call) {}
  private async ask<T>(request: object): Promise<T> {
    return JSON.parse(await this.send(JSON.stringify(request)));
  }
  state() { return this.ask<BookState>({ do: "state" }); }
  rows(sheet: number, from: number, count: number) {
    return this.ask<{ revision: number; from: number; rows: Cell[][] }>({ do: "rows", sheet, from, count });
  }
  setCell(sheet: number, [row, column]: At, text: string) {
    return this.ask<Edited>({ do: "setCell", sheet, row, column, text });
  }
  undo() { return this.ask<Edited>({ do: "undo" }); }
  redo() { return this.ask<Edited>({ do: "redo" }); }
  text() { return this.ask<string>({ do: "text" }); }
  plot(name: string, width: number, height: number, ink: string) {
    return this.ask<string>({ do: "plot", name, width, height, ink });
  }
  references(text: string, sheet: number, [row, column]: At) {
    return this.ask<RefBox[]>({ do: "references", text, sheet, row, column });
  }
  arrowPicks(text: string, cursor: number) { return this.ask<boolean>({ do: "arrowPicks", text, cursor }); }
  pick(text: string, selection: [number, number], sheet: number, here: At, to: At, absolute: boolean) {
    return this.ask<PickEdit>({ do: "pick", text, selection, sheet, here, to, absolute });
  }
  stretch(edit: PickEdit, sheet: number, here: At, from: At, to: At, absolute: boolean) {
    return this.ask<PickEdit>({ do: "stretch", edit, sheet, here, from, to, absolute });
  }
}
