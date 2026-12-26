// The latest results of each note that is shown, and who shows them.
import type { Results } from "./results.ts";

/** The rows a sheet shows at first, as the engine gives them. */
export const FIRST = 50;
/** How many more each press of the button gives. */
const MORE = 200;
/** A note that took longer than this, in ms, waits for a pause in typing. */
const SLOW = 50;
const PAUSE = 400;
/** How many notes that nobody shows are kept. */
const KEPT = 5;
/** Results older than this, in ms, are made again when the note is opened. */
const OLD = 1000;

export type Read = (text: string, open: Record<string, number>) => Results;
export interface Known {
  text: string;
  /** `null` where the engine gave the note up. */
  results: Results | null;
  /** The text has changed since, and the results wait for a pause in typing. */
  pending: boolean;
}

interface Entry extends Known {
  open: Record<string, number>;
  took: number;
  at: number;
  timer: number;
  views: Set<(known: Known) => void>;
}

export class Notes {
  private read: Read;
  private entries = new Map<string, Entry>();

  constructor(read: Read) {
    this.read = read;
  }

  /** The results of the note at `path`, whose text is `text`. */
  get(path: string, text: string): Known {
    let entry = this.entries.get(path);
    if (!entry) {
      entry = { text, results: null, pending: false, open: {}, took: 0, at: 0, timer: 0, views: new Set() };
      this.calculate(entry, text);
    } else if (entry.text !== text) {
      this.renew(entry, text);
    }
    // Last in the order is the one used last.
    this.entries.delete(path);
    this.entries.set(path, entry);
    this.trim();
    return entry;
  }

  /** Calls `view` whenever the results change, until the answer is called. */
  watch(path: string, view: (known: Known) => void): () => void {
    const entry = this.entries.get(path);
    entry?.views.add(view);
    return () => {
      entry?.views.delete(view);
    };
  }

  /** The note reads `text` now, saved or not. */
  changed(path: string, text: string) {
    const entry = this.entries.get(path);
    if (!entry || (entry.text === text && !entry.pending)) return;
    if (!entry.views.size) {
      this.forget(path);
      return;
    }
    clearTimeout(entry.timer);
    if (entry.took <= SLOW) {
      this.renew(entry, text);
      return;
    }
    entry.timer = setTimeout(() => this.renew(entry, text), PAUSE) as unknown as number;
    if (!entry.pending) {
      entry.pending = true;
      this.tell(entry);
    }
  }

  /** The note was opened: what depends on the time or on chance is new. */
  opened(path: string) {
    const entry = this.entries.get(path);
    if (!entry || Date.now() - entry.at < OLD) return;
    if (entry.views.size) this.renew(entry, entry.text);
    else this.forget(path);
  }

  renamed(from: string, to: string) {
    const entry = this.entries.get(from);
    if (!entry) return;
    this.entries.delete(from);
    this.entries.set(to, entry);
  }

  /** Shows more rows of a sheet. */
  more(path: string, sheet: string) {
    const entry = this.entries.get(path);
    if (!entry) return;
    entry.open[sheet] = (entry.open[sheet] ?? FIRST) + MORE;
    this.renew(entry, entry.text);
  }

  clear() {
    for (const path of [...this.entries.keys()]) this.forget(path);
  }

  private renew(entry: Entry, text: string) {
    clearTimeout(entry.timer);
    entry.pending = false;
    this.calculate(entry, text);
    this.tell(entry);
  }

  private tell(entry: Entry) {
    for (const view of [...entry.views]) view(entry);
  }

  private calculate(entry: Entry, text: string) {
    entry.at = Date.now();
    entry.text = text;
    try {
      entry.results = this.read(text, entry.open);
    } catch (e) {
      console.error("Omasheet could not calculate this note", e);
      entry.results = null;
    }
    entry.took = Date.now() - entry.at;
  }

  private forget(path: string) {
    clearTimeout(this.entries.get(path)?.timer);
    this.entries.delete(path);
  }

  private trim() {
    const idle = [...this.entries].filter(([, e]) => !e.views.size);
    for (const [path] of idle.slice(0, -KEPT)) this.forget(path);
  }
}
