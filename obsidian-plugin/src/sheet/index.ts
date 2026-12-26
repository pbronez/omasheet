// What only the full plugin has: the whole app in a tab, and import.
import { type Plugin, TFile } from "obsidian";
import rates from "../../build/rates.json";
import { SheetApp } from "./app.ts";
import { DATA_VIEW, DataView } from "./data.ts";
import { SHEET, SheetView } from "./view.ts";

const DATA = ["xlsx", "csv", "json", "parquet"];

export function addSheets(plugin: Plugin): SheetApp {
  const { app } = plugin;
  const { vault, workspace } = app;
  const sheets = new SheetApp(app, plugin.manifest.dir ?? "", JSON.stringify(rates));
  plugin.registerView(SHEET, (leaf) => new SheetView(leaf, sheets));
  plugin.registerExtensions(["omx"], SHEET);
  // Obsidian lists files only if something opens them. JSON is left to others.
  plugin.registerView(DATA_VIEW, (leaf) => new DataView(leaf, sheets));
  plugin.registerExtensions(DATA.filter((d) => d !== "json"), DATA_VIEW);
  plugin.registerEvent(vault.on("create", (file) => sheets.disk?.add(file)));
  plugin.registerEvent(vault.on("modify", (file) => sheets.disk?.add(file)));
  plugin.registerEvent(vault.on("delete", (file) => sheets.disk?.remove(file.path)));
  plugin.registerEvent(vault.on("rename", (file, old) => (sheets.disk?.remove(old), sheets.disk?.add(file))));
  plugin.registerEvent(workspace.on("css-change", () => sheets.retheme()));
  plugin.registerEvent(
    workspace.on("active-leaf-change", (leaf) => leaf?.view instanceof SheetView && leaf.view.focus()),
  );
  plugin.addCommand({ id: "new-sheet", name: "New sheet", callback: () => void sheets.newFile() });
  plugin.addRibbonIcon("table", "New Omasheet sheet", () => void sheets.newFile());
  plugin.registerEvent(
    workspace.on("file-menu", (menu, file) => {
      if (file instanceof TFile && DATA.includes(file.extension.toLowerCase()))
        menu.addItem((i) => i.setTitle("Open as a sheet").setIcon("table").onClick(() => void sheets.importFile(file)));
    }),
  );
  return sheets;
}
