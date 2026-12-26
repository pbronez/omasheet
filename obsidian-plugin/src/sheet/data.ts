// A workbook or a table of data, which the app reads but does not edit in place.
import { FileView, type TFile, type WorkspaceLeaf } from "obsidian";
import type { SheetApp } from "./app.ts";

export const DATA_VIEW = "omasheet-data";

export class DataView extends FileView {
  private sheets: SheetApp;

  constructor(leaf: WorkspaceLeaf, sheets: SheetApp) {
    super(leaf);
    this.sheets = sheets;
  }
  getViewType() {
    return DATA_VIEW;
  }
  getIcon() {
    return "table";
  }
  async onLoadFile(file: TFile) {
    const box = this.contentEl.createDiv("omasheet-data");
    box.createEl("p", { text: `${file.name}, ${Math.max(1, Math.round(file.stat.size / 1000)).toLocaleString()} kB` });
    const button = box.createEl("button", { text: "Open as a sheet", cls: "mod-cta" });
    button.onclick = () => void this.sheets.importFile(file, this.leaf);
    box.createEl("p", { text: "Makes an .omx file beside it. This file stays as it is.", cls: "setting-item-description" });
  }
  async onUnloadFile() {
    this.contentEl.empty();
  }
}
