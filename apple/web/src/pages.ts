import type { Backend, Cell } from "./backend";

const SIZE = 100;

/**
 * The rows near the ones on screen, fetched a page at a time. After an edit the
 * old rows stay until the new ones arrive, so the grid doesn't flash.
 */
export class Pages {
  private pages = new Map<number, { revision: number; rows: Cell[][] }>();
  private asked = new Set<string>();
  private revision = 0;
  private wanted: [number, number] = [0, 0];

  constructor(private backend: Backend, readonly sheet: number, private arrived: (from: number, to: number) => void) {}

  cell(row: number, column: number): Cell | undefined {
    return this.pages.get(Math.floor(row / SIZE))?.rows[row % SIZE]?.[column];
  }

  /** Resolves when the rows on screen are those of `revision`. */
  async show(revision: number, from = this.wanted[0], to = this.wanted[1]) {
    this.revision = revision;
    this.wanted = [from, to];
    const first = Math.floor(from / SIZE), last = Math.floor(to / SIZE);
    const seen: Promise<void>[] = [];
    for (let page = Math.max(0, first - 1); page <= last + 1; page++) {
      const got = this.fetch(page);
      if (page >= first && page <= last) seen.push(got);
    }
    for (const page of this.pages.keys()) {
      if (page < first - 20 || page > last + 20) this.pages.delete(page);
    }
    await Promise.all(seen);
  }

  /** Another engine has the file now, and counts its revisions from the start. */
  forget() {
    for (const page of this.pages.values()) page.revision = 0;
    this.asked.clear();
  }

  private async fetch(page: number) {
    const revision = this.revision, key = `${page}@${revision}`;
    if (this.pages.get(page)?.revision === revision || this.asked.has(key)) return;
    this.asked.add(key);
    try {
      const got = await this.backend.rows(this.sheet, page * SIZE, SIZE);
      if (got.revision < (this.pages.get(page)?.revision ?? 0)) return;
      this.pages.set(page, got);
      this.arrived(page * SIZE, page * SIZE + got.rows.length);
    } finally {
      this.asked.delete(key);
    }
  }
}
