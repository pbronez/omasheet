// Opens .omx files in Obsidian, in the same grid as the Swift app.
import { FileView, Notice, Platform, Plugin, TFile, type WorkspaceLeaf } from "obsidian";
import { mount } from "./mount";
import { WasmEngine } from "./wasm";

const TYPE = "omasheet-grid";

class SheetView extends FileView {
  private engine?: WasmEngine;
  private book?: ReturnType<typeof mount>;
  /** The file's text when last read or written: a save must find it unchanged. */
  private saved = "";
  private saving = Promise.resolve();
  private conflict?: HTMLElement;
  private typing = false;

  constructor(leaf: WorkspaceLeaf, private plugin: Plugin) { super(leaf); }
  getViewType() { return TYPE; }
  getIcon() { return "table"; }
  canAcceptExtension(extension: string) { return extension === "omx"; }

  async onOpen() {
    this.addAction("redo-2", "Redo", () => void this.book?.run("redo"));
    this.addAction("undo-2", "Undo", () => void this.book?.run("undo"));
  }

  async onLoadFile(file: TFile) {
    this.contentEl.addClass("omasheet-view");
    this.saved = await this.app.vault.read(file);
    this.engine = new WasmEngine();
    await this.engine.open(this.saved);
    this.book = mount(this.contentEl.createDiv({ cls: "omasheet-book" }), this.engine.call, { touch: Platform.isMobile, changed: () => this.save(file), typing: now => { this.typing = now; } });
  }

  async onUnloadFile() {
    await this.book?.run("commit");
    await this.saving;
    this.book?.unmount();
    this.contentEl.empty();
    this.engine?.close();
    this.conflict?.remove();
    this.conflict = this.book = this.engine = undefined;
  }

  private save(file: TFile) {
    this.saving = this.saving.then(async () => {
      if (this.conflict || !this.book) return;
      const ours = await this.book.backend.text();
      let theirs: string | undefined;
      // `process` reads and writes in one step, so nothing can get in between.
      await this.app.vault.process(file, now => {
        if (now !== this.saved && now !== ours) { theirs = now; return now; }
        return ours;
      });
      if (theirs === undefined) this.saved = ours; else this.ask(file);
    }).catch(e => { new Notice(`Omasheet: not saved. ${e}`); });
  }

  /** Called for each change to a file in the vault, ours included. */
  async outside(file: TFile) {
    if (file !== this.file || !this.engine || !this.book) return;
    await this.saving;
    const now = await this.app.vault.read(file);
    if (now === this.saved || this.conflict) return;
    if (this.typing || await this.book.backend.text() !== this.saved) return this.ask(file);
    await this.reload(now);
  }

  private async reload(text: string) {
    await this.engine!.open(text);
    this.saved = text;
    await this.book!.run("reload");
  }

  private ask(file: TFile) {
    if (this.conflict) return;
    const el = this.conflict = this.containerEl.createDiv({ cls: "omasheet-conflict" });
    this.containerEl.insertBefore(el, this.contentEl);
    el.createSpan({ text: "This file was changed by another program, so your edits aren't saved. " });
    const close = () => { el.remove(); this.conflict = undefined; };
    el.createEl("button", { text: "Use the other version" }).onclick = async () => {
      close(); await this.reload(await this.app.vault.read(file));
    };
    el.createEl("button", { text: "Overwrite with mine" }).onclick = async () => {
      this.saved = await this.app.vault.read(file); close(); this.save(file);
    };
  }
}

export default class OmasheetGrid extends Plugin {
  async onload() {
    this.registerView(TYPE, leaf => new SheetView(leaf, this));
    this.registerExtensions(["omx"], TYPE);
    this.registerEvent(this.app.vault.on("modify", file => {
      for (const leaf of this.app.workspace.getLeavesOfType(TYPE)) {
        if (leaf.view instanceof SheetView && file instanceof TFile) void leaf.view.outside(file);
      }
    }));
  }
}
