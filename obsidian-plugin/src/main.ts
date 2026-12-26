import { MarkdownView, Plugin, TFile } from "obsidian";
import { gunzipSync } from "fflate";
import packed from "../build/engine.b64";
import rates from "../build/rates.json";
import { closePopovers } from "./draw.ts";
import { Engine } from "./engine.ts";
import { Notes } from "./notes.ts";
import { Reading } from "./reading.ts";
import type { addSheets } from "./sheet/index.ts";

async function load(): Promise<Engine> {
  const zipped = Uint8Array.from(atob(packed), (c) => c.charCodeAt(0));
  const module = await WebAssembly.compile(gunzipSync(zipped));
  return new Engine(module, JSON.stringify(rates));
}

export default class OmasheetPlugin extends Plugin {
  private notes?: Notes;

  /** The full plugin's sheets; read by its tests. */
  sheets?: ReturnType<typeof addSheets>;

  async onload() {
    if (!LITE) this.sheets = require("./sheet/index.ts").addSheets(this);
    const engine = await load();
    const notes = new Notes((text, open) => engine.read(text, open));
    this.notes = notes;
    const reading = new Reading(this.app, notes);
    // After the others, so that what they draw is there.
    this.registerMarkdownPostProcessor((el, ctx) => reading.section(el, ctx), 100);

    const { vault, workspace } = this.app;
    this.registerEvent(
      workspace.on("editor-change", (editor, info) => {
        if (info.file) notes.changed(info.file.path, editor.getValue());
      }),
    );
    this.registerEvent(
      vault.on("modify", async (file) => {
        if (file instanceof TFile && file.extension === "md") notes.changed(file.path, await vault.cachedRead(file));
      }),
    );
    this.registerEvent(vault.on("rename", (file, old) => notes.renamed(old, file.path)));
    this.registerEvent(
      workspace.on("file-open", (file) => {
        closePopovers();
        if (file) notes.opened(file.path);
      }),
    );
    this.app.workspace.onLayoutReady(() => this.redraw());
  }

  onunload() {
    this.notes?.clear();
    closePopovers();
    this.redraw();
  }

  /** Has Obsidian draw the notes that are open again, with or without the plugin. */
  private redraw() {
    this.app.workspace.iterateAllLeaves(({ view }) => {
      if (view instanceof MarkdownView) view.previewMode.rerender(true);
    });
  }
}
