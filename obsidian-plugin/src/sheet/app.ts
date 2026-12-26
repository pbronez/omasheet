// The Omasheet app, compiled to WebAssembly: one for all the tabs, started with
// the first of them. sheet/app/main.cpp has the other side of what is called here.
import { type App, Notice, TFile, type WorkspaceLeaf } from "obsidian";
import start from "../../build/sheet.cjs";
import { Disk, ROOT, type FS } from "./disk.ts";
import { pickFile, pickName } from "./pick.ts";
import { theme } from "./theme.ts";

interface Module {
  FS: FS;
  ENV: Record<string, string>;
  callMain(args: string[]): void;
  qtAddContainerElement(el: HTMLElement): void;
  qtRemoveContainerElement(el: HTMLElement): void;
  qtResizeContainerElement(el: HTMLElement): void;
  sheetOpen(id: string, path: string, dark: boolean): void;
  sheetClose(id: string): void;
  sheetChanged(id: string): void;
  sheetActivate(id: string): void;
  sheetTheme(dark: boolean): void;
  sheetImport(path: string, target: string): string;
  sheetPicked(asked: number, path: string): void;
}

const HOME = "/home/web_user";
const dark = () => document.body.hasClass("theme-dark");
const inVault = (path: string) => path.replace(`${ROOT}/`, "");

/** What a tab gives to be told of what the app does with its file. */
export interface Tab {
  wrote(text: string): void;
  focus(): void;
}

export class SheetApp {
  private app: App;
  private folder: string;
  private rates: string;
  private module!: Module;
  private started?: Promise<void>;
  private tabs = new Map<string, { tab: Tab; el: HTMLElement; path: string }>();
  private importing?: (text: string) => Promise<void>;
  disk?: Disk;
  /** How long starting took, in ms: unpacking, compiling, and the app itself. */
  timing: Record<string, number> = {};

  constructor(app: App, folder: string, rates: string) {
    this.app = app;
    this.folder = folder;
    this.rates = rates;
  }

  async open(id: string, path: string, el: HTMLElement, tab: Tab, text: string) {
    await (this.started ??= this.start());
    this.disk?.put(path, text);
    this.tabs.set(id, { tab, el, path });
    this.module.qtAddContainerElement(el);
    this.module.sheetOpen(id, `${ROOT}/${path}`, dark());
  }

  close(id: string) {
    const it = this.tabs.get(id);
    if (!it) return;
    this.module.sheetClose(id);
    this.tabs.delete(id);
    // Qt takes the window down in its own time, and needs its element until then.
    window.setTimeout(() => this.module.qtRemoveContainerElement(it.el), 100);
  }

  changed(id: string, text: string) {
    const it = this.tabs.get(id);
    if (!it) return;
    this.disk?.put(it.path, text);
    this.module.sheetChanged(id);
  }

  activate(id: string) {
    if (this.tabs.has(id)) this.module.sheetActivate(id);
  }

  resized(id: string) {
    const it = this.tabs.get(id);
    if (it) this.module.qtResizeContainerElement(it.el);
  }

  retheme() {
    if (!this.disk) return;
    this.dress();
    this.module.sheetTheme(dark());
  }

  /** Gives the app Obsidian's colors, where it looks for those of the desktop. */
  private dress() {
    const { FS } = this.module;
    const dir = `${HOME}/.local/state/omarchy/current/theme`;
    FS.mkdirTree(dir);
    FS.writeFile(`${dir}/colors.toml`, theme(dark()));
  }

  private async start() {
    const clock = performance.now();
    const packed = await this.app.vault.adapter.readBinary(`${this.folder}/sheet.wasm.gz`);
    const bytes = await new Response(new Blob([packed]).stream().pipeThrough(new DecompressionStream("gzip"))).arrayBuffer();
    this.timing.unpack = performance.now() - clock;
    const wasm = await WebAssembly.compile(bytes);
    this.timing.compile = performance.now() - clock - this.timing.unpack;
    const config = {
      qtContainerElements: [] as HTMLElement[],
      noInitialRun: true,
      omasheet: this.page(),
      instantiateWasm: (imports: WebAssembly.Imports, done: (i: WebAssembly.Instance, m: WebAssembly.Module) => void) => {
        void WebAssembly.instantiate(wasm, imports).then((instance) => done(instance, wasm));
        return {};
      },
    };
    this.module = (await start(config)) as unknown as Module;
    const { FS, ENV } = this.module;
    Object.assign(ENV, { HOME, TZ: Intl.DateTimeFormat().resolvedOptions().timeZone });
    FS.mkdirTree(`${HOME}/.cache/omasheet`);
    FS.writeFile(`${HOME}/.cache/omasheet/rates.json`, this.rates);
    this.disk = new Disk(FS, this.app.vault, (path, data) => void this.wrote(path, data));
    this.dress();
    this.module.callMain([]);
    this.timing.start = performance.now() - clock - this.timing.unpack - this.timing.compile;
  }

  /** The app has written a file: into the tab that shows it, or into the vault. */
  private async wrote(path: string, data: Uint8Array) {
    if (this.importing) return this.importing(new TextDecoder().decode(data));
    for (const { tab, path: shown } of this.tabs.values()) {
      if (shown === path) return tab.wrote(new TextDecoder().decode(data));
    }
    const { vault, workspace } = this.app;
    const leaf = workspace.activeLeaf;
    let file = vault.getAbstractFileByPath(path);
    const buffer = data.buffer as ArrayBuffer;
    try {
      if (file instanceof TFile) await vault.modifyBinary(file, buffer);
      else file = await vault.createBinary(path, buffer);
      new Notice(`Saved ${path}`);
      // Saved under another name: the app goes on with that file, so its tab does too.
      if (path.endsWith(".omx") && file instanceof TFile) await leaf?.openFile(file);
    } catch (e) {
      new Notice(`Could not save ${path}: ${(e as Error).message}`);
    }
  }

  /** What the app asks of Obsidian: `Vault` in its QML. */
  private page() {
    const { workspace, vault } = this.app;
    return {
      openFile: async (path: string) => {
        const file = vault.getAbstractFileByPath(inVault(path));
        if (!(file instanceof TFile)) return;
        if (file.extension === "omx") return workspace.getLeaf("tab").openFile(file);
        await this.importFile(file);
      },
      newFile: () => void this.newFile(),
      closeTab: () => workspace.activeLeaf?.detach(),
      pick: (asked: number, save: boolean, title: string, filters: string, suffix: string, suggested: string) => {
        const done = (path: string) => {
          this.module.sheetPicked(asked, path && `${ROOT}/${path}`);
          // Obsidian gives the keyboard back to nobody once its dialog has gone.
          window.setTimeout(() => {
            for (const { tab } of this.tabs.values()) if (tab === (workspace.activeLeaf?.view as unknown)) tab.focus();
          });
        };
        if (save) return pickName(this.app, title, suffix, inVault(suggested), done);
        const kinds = [...(filters.split("\n")[0] ?? "").matchAll(/\*\.(\w+)/g)].map((m) => m[1]);
        pickFile(this.app, title, kinds, done);
      },
    };
  }

  async newFile(folder = this.app.workspace.getActiveFile()?.parent?.path ?? "/") {
    const { vault, workspace } = this.app;
    const file = await vault.create(this.free(folder, "Untitled"), "");
    await workspace.getLeaf("tab").openFile(file);
  }

  /** A workbook or a table of data becomes an .omx file beside it, as in the app. */
  async importFile(file: TFile, leaf?: WorkspaceLeaf) {
    await (this.started ??= this.start());
    const { vault, workspace } = this.app;
    const folder = file.parent?.path ?? "/";
    const path = this.free(folder, file.basename);
    const [ok, notes] = await new Promise<[boolean, string]>((done) => {
      this.importing = async (text) => {
        this.importing = undefined;
        // A sheet that reads its rows from the file names it by its place on this disk.
        const here = `${ROOT}/${folder === "/" ? "" : `${folder}/`}`;
        await vault.create(path, text.replaceAll(here, ""));
        done([true, said.slice(1)]);
      };
      const said = this.module.sheetImport(`${ROOT}/${file.path}`, `${ROOT}/${path}`);
      if (said[0] !== "+") {
        this.importing = undefined;
        done([false, said.slice(1)]);
      }
    });
    if (notes) new Notice(notes, 10000);
    if (!ok) return;
    const made = vault.getAbstractFileByPath(path);
    if (made instanceof TFile) await (leaf ?? workspace.getLeaf("tab")).openFile(made);
  }

  private free(folder: string, name: string) {
    const base = folder === "/" ? "" : `${folder}/`;
    for (let n = 0; ; n++) {
      const path = `${base}${name}${n ? ` ${n}` : ""}.omx`;
      if (!this.app.vault.getAbstractFileByPath(path)) return path;
    }
  }
}
