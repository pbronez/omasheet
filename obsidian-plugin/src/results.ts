// What the engine answers, as engine/src/note.rs describes it. Places count in
// UTF-16 units, as strings here and Obsidian's editor do.

export interface Place {
  from: number;
  to: number;
}

export type State = "ready" | "waiting" | "mistake";

export interface Mistake {
  place: Place;
  message: string;
  help?: string;
  fix?: { place: Place; to: string[] };
  also?: Place[];
}

export interface Shown {
  text: string;
  number?: number;
  unit?: string;
}

export interface Look {
  bold: boolean;
  italic: boolean;
  level: number;
  summary: boolean;
}

export interface Written {
  place: Place;
  text: string;
}

export interface Cell extends Shown {
  state: State;
  markdown?: boolean;
  written?: Written;
  mistake?: Mistake;
  rated?: boolean;
}

export interface Column {
  name: string;
  head: string;
  align: "auto" | "left" | "center" | "right";
  formula?: Written;
  style?: Look;
}

export interface Row {
  place?: Place;
  style?: Look;
  cells: Cell[];
}

export interface Table {
  columns: Column[];
  rows: Row[];
  /** How many rows there are, of which `rows` holds the first. */
  total: number;
}

export interface Item extends Shown {
  kind: "const" | "sheet" | "plot" | "function" | "inline" | "line";
  name?: string;
  place: Place;
  at: Place;
  block?: number;
  state: State;
  written?: Written;
  table?: Table;
  svg?: string;
  mistakes?: Mistake[];
  needs?: { name: string; place: Place; message: string };
  rated?: boolean;
}

export interface Block {
  place: Place;
  inner: Place;
}

export interface Results {
  active: boolean;
  blocks: Block[];
  items: Item[];
  escaped: Place[];
  /** The date of the exchange rates, where a result depends on them. */
  rates: string | null;
}
