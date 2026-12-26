// The vault as the folder /vault of the app's file system, which is in memory.
// The app reads and writes its files there as on any disk, and waits for each:
// so a file's bytes are fetched when they are first read, without waiting for
// Obsidian, and what is written is handed to Obsidian once the app closes it.
import { FileSystemAdapter, Platform, TFile, TFolder, normalizePath, type TAbstractFile, type Vault } from "obsidian";

export const ROOT = "/vault";

interface Node {
  name: string;
  mode: number;
  contents: Uint8Array | Record<string, Node>;
  usedBytes: number;
  mtime: number;
  node_ops: Record<string, unknown> & { mknod?: (parent: Node, name: string, mode: number, dev: number) => Node };
  stream_ops: Record<string, unknown>;
}
/** The part of Emscripten's FS that is used here. */
export interface FS {
  mkdirTree(path: string): void;
  mknod(path: string, mode: number, dev: number): Node;
  lookupPath(path: string): { node: Node };
  analyzePath(path: string): { exists: boolean; object: Node };
  unlink(path: string): void;
  rmdir(path: string): void;
  writeFile(path: string, data: string | Uint8Array): void;
  isDir(mode: number): boolean;
}

const FILE = 0o100644;

export class Disk {
  private fs: FS;
  private vault: Vault;
  private wrote: (path: string, bytes: Uint8Array) => void;
  /** Set while the files here are made to match the vault, which must not write to it. */
  private quiet = false;

  constructor(fs: FS, vault: Vault, wrote: (path: string, bytes: Uint8Array) => void) {
    this.fs = fs;
    this.vault = vault;
    this.wrote = wrote;
    fs.mkdirTree(ROOT);
    this.watch(fs.lookupPath(ROOT).node, "");
    for (const file of vault.getAllLoadedFiles()) this.add(file);
  }

  /** A file or folder that is new in the vault. */
  add(file: TAbstractFile) {
    if (file.path === "/") return;
    const path = `${ROOT}/${file.path}`;
    this.quietly(() => {
      if (file instanceof TFolder) {
        if (this.fs.analyzePath(path).exists) return;
        this.fs.mkdirTree(path);
        this.watch(this.fs.lookupPath(path).node, file.path);
      } else if (file instanceof TFile) {
        if (!this.fs.analyzePath(path).exists) this.fs.mknod(path, FILE, 0);
        this.lazy(this.fs.lookupPath(path).node, file);
      }
    });
  }

  remove(path: string) {
    const at = `${ROOT}/${path}`;
    const { exists, object } = this.fs.analyzePath(at);
    if (!exists) return;
    this.quietly(() => {
      if (!this.fs.isDir(object.mode)) return this.fs.unlink(at);
      for (const name of Object.keys(object.contents)) this.remove(`${path}/${name}`);
      this.fs.rmdir(at);
    });
  }

  /** Puts text at a path that Obsidian has just read. */
  put(path: string, text: string) {
    const at = `${ROOT}/${path}`;
    if (!this.fs.analyzePath(at).exists) this.quietly(() => this.fs.mknod(at, FILE, 0));
    const { node } = this.fs.lookupPath(at);
    this.hold(node, new TextEncoder().encode(text), Date.now());
  }

  private quietly(work: () => void) {
    const before = this.quiet;
    this.quiet = true;
    try {
      work();
    } finally {
      this.quiet = before;
    }
  }

  private hold(node: Node, bytes: Uint8Array, mtime: number) {
    for (const [key, value] of [["contents", bytes], ["usedBytes", bytes.length]] as const)
      Object.defineProperty(node, key, { value, writable: true, configurable: true, enumerable: true });
    node.mtime = mtime;
  }

  /** Has the file say its size, and fetch its bytes once they are asked for. */
  private lazy(node: Node, file: TFile) {
    const load = () => this.hold(node, this.fetch(file), file.stat.mtime);
    const set = (key: "contents" | "usedBytes") => (value: unknown) => {
      // A file emptied to be written anew needs nothing fetched.
      this.hold(node, new Uint8Array(0), Date.now());
      (node as unknown as Record<string, unknown>)[key] = value;
    };
    Object.defineProperty(node, "contents", {
      get: () => (load(), node.contents), set: set("contents"), configurable: true, enumerable: true,
    });
    Object.defineProperty(node, "usedBytes", {
      get: () => file.stat.size, set: set("usedBytes"), configurable: true, enumerable: true,
    });
    node.mtime = file.stat.mtime;
  }

  private fetch(file: TFile): Uint8Array {
    const { adapter } = this.vault;
    if (Platform.isDesktopApp && adapter instanceof FileSystemAdapter) {
      const fs = (window as unknown as { require(name: string): { readFileSync(path: string): Uint8Array } }).require("fs");
      return new Uint8Array(fs.readFileSync(adapter.getFullPath(file.path)));
    }
    // A phone has no way to read at once but this one, which gives text.
    const ask = new XMLHttpRequest();
    ask.open("GET", this.vault.getResourcePath(file), false);
    ask.overrideMimeType("text/plain; charset=x-user-defined");
    ask.send();
    return Uint8Array.from(ask.responseText, (c) => c.charCodeAt(0) & 255);
  }

  /** Has the folder say when the app makes or writes a file in it. */
  private watch(folder: Node, path: string) {
    const make = folder.node_ops.mknod;
    if (!make) return;
    folder.node_ops = {
      ...folder.node_ops,
      mknod: (parent, name, mode, dev) => {
        const node = make(parent, name, mode, dev);
        const at = normalizePath(`${path}/${name}`);
        if (this.fs.isDir(node.mode)) this.watch(node, at);
        else this.follow(node, at);
        return node;
      },
    };
  }

  private follow(node: Node, path: string) {
    const ops = node.stream_ops as Record<string, (...args: unknown[]) => unknown>;
    let dirty = false;
    node.stream_ops = {
      ...ops,
      write: (...args: unknown[]) => {
        dirty = true;
        return ops.write(...args);
      },
      close: () => {
        if (!dirty || this.quiet) return;
        dirty = false;
        this.wrote(path, (node.contents as Uint8Array).slice(0, node.usedBytes));
      },
    };
  }
}
