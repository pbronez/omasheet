// Obsidian's own ways to pick a file and to name one, for the app's dialogs.
import { type App, FuzzySuggestModal, Modal, Notice, Setting, type TFile, normalizePath } from "obsidian";

class Files extends FuzzySuggestModal<TFile> {
  private files: TFile[];
  private done: (path: string) => void;
  private picked = "";

  constructor(app: App, files: TFile[], done: (path: string) => void) {
    super(app);
    this.files = files;
    this.done = done;
  }
  getItems() {
    return this.files;
  }
  getItemText(file: TFile) {
    return file.path;
  }
  onChooseItem(file: TFile) {
    this.picked = file.path;
  }
  onClose() {
    super.onClose();
    // Obsidian closes the list just before it says what was chosen.
    window.setTimeout(() => this.done(this.picked));
  }
}

/** Asks for a file of the vault with one of these endings. Gives an empty path if none is picked. */
export function pickFile(app: App, title: string, kinds: string[], done: (path: string) => void) {
  const files = app.vault.getFiles().filter((f) => !kinds.length || kinds.includes(f.extension.toLowerCase()));
  const list = new Files(app, files.sort((a, b) => b.stat.mtime - a.stat.mtime), done);
  list.setPlaceholder(title);
  list.emptyStateText = kinds.length ? `No ${kinds.map((k) => `.${k}`).join(", ")} files in this vault` : "No files";
  list.open();
}

/** Asks where in the vault to write a file. Gives an empty path if it is not to be. */
export function pickName(app: App, title: string, suffix: string, suggested: string, done: (path: string) => void) {
  let name = suggested, said = "";
  const box = new Modal(app);
  box.setTitle(title);
  const save = async () => {
    let path = normalizePath(name);
    if (suffix && !path.toLowerCase().endsWith(`.${suffix}`)) path += `.${suffix}`;
    const folder = path.includes("/") ? path.slice(0, path.lastIndexOf("/")) : "/";
    if (!app.vault.getAbstractFileByPath(folder)) return void new Notice(`There is no folder ${folder}`);
    if (app.vault.getAbstractFileByPath(path) && !window.confirm(`Replace ${path}?`)) return;
    said = path;
    box.close();
  };
  new Setting(box.contentEl).setName("In this vault").addText((text) => {
    text.setValue(suggested).onChange((value) => (name = value));
    text.inputEl.addClass("omasheet-path");
    text.inputEl.addEventListener("keydown", (e) => e.key === "Enter" && !e.isComposing && void save());
  });
  new Setting(box.contentEl).addButton((b) => b.setButtonText("Save").setCta().onClick(() => void save()));
  box.onClose = () => done(said);
  box.open();
}
