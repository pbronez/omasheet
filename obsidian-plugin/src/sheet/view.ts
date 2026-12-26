// A tab with the app's own window on an .omx file. Obsidian reads the file,
// saves it and says when something else changed it, as for a note.
import { Notice, Platform, Scope, TextFileView, type WorkspaceLeaf } from "obsidian";
import type { SheetApp, Tab } from "./app.ts";

export const SHEET = "omasheet-sheet";
let count = 0;

// Shortcuts both have, for getting about: Obsidian keeps these, with its command palette.
const OBSIDIANS = new Set(["n", "o", "p", "t", "w", "tab", ","]);

export class SheetView extends TextFileView implements Tab {
  private sheets: SheetApp;
  private tabId = `tab${++count}`;
  private el?: HTMLElement;
  private shown?: string;
  private typing?: HTMLElement;
  /** What the app has. Obsidian sets `data` before it asks for it to be shown. */
  private text?: string;

  constructor(leaf: WorkspaceLeaf, sheets: SheetApp) {
    super(leaf);
    this.sheets = sheets;
    this.scope = new Scope(this.app.scope);
    this.scope.register(null, null, (e) => {
      const mod = Platform.isMacOS ? e.metaKey : e.ctrlKey;
      return mod && !e.altKey && OBSIDIANS.has(e.key.toLowerCase()) ? undefined : true;
    });
  }

  getViewType() {
    return SHEET;
  }
  getDisplayText() {
    return this.file?.basename ?? "Sheet";
  }
  getIcon() {
    return "table";
  }

  getViewData() {
    return this.data;
  }

  /** Obsidian has read the file, for the first time or because it changed. */
  setViewData(data: string) {
    const path = this.file?.path;
    if (!path) return;
    const known = this.shown === path;
    if (known && this.text === data) return;
    this.text = data;
    if (known) return this.sheets.changed(this.tabId, data);
    this.leave();
    this.shown = path;
    this.contentEl.addClass("omasheet-sheet");
    const el = (this.el = this.contentEl.createDiv("omasheet-screen"));
    el.addEventListener("pointerdown", () => window.setTimeout(() => this.keys()));
    const note = this.contentEl.createDiv({ cls: "omasheet-loading", text: "Opening…" });
    this.sheets.open(this.tabId, path, el, this, data).then(
      () => note.remove(),
      (e: Error) => {
        note.setText(`Omasheet could not start: ${e.message ?? e}`);
        new Notice("Omasheet could not start");
        console.error(e);
      },
    );
  }

  clear() {}

  /** The app has saved. */
  wrote(text: string) {
    if (text === this.text) return;
    this.data = this.text = text;
    this.requestSave();
  }

  private leave() {
    if (!this.el) return;
    this.sheets.close(this.tabId);
    const { el } = this;
    window.setTimeout(() => el.remove(), 200);
    this.el = this.shown = this.typing = undefined;
    this.tabId = `tab${++count}`;
  }

  async onUnloadFile(file: Parameters<TextFileView["onUnloadFile"]>[0]) {
    this.leave();
    await super.onUnloadFile(file);
  }
  onResize() {
    this.sheets.resized(this.tabId);
  }
  focus() {
    this.sheets.activate(this.tabId);
    this.keys();
  }

  /**
   * Gives the app the keyboard. Qt does so only when it thinks it has not got
   * it, and is not told when Obsidian takes it, for a dialog or another tab.
   */
  private keys() {
    const root = this.el?.firstElementChild?.shadowRoot;
    if (!root) return;
    if (!root.activeElement) {
      this.typing?.focus();
      // What had it may be gone, or hidden as a field's is once the field is done with.
      if (!root.activeElement) root.querySelector<HTMLElement>(".qt-window-focus-helper")?.focus();
    }
    root.addEventListener("focusin", this.typed);
  }
  private typed = (e: Event) => (this.typing = e.target as HTMLElement);
}
