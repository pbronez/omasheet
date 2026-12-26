/** Whether this is the lite plugin. `build.mjs` fills it in. */
declare const LITE: boolean;

/** For what only one edition has: esbuild leaves it out where `LITE` rules it out, but keeps an import. */
declare function require(path: "./sheet/index.ts"): typeof import("./sheet/index.ts");

// The files `npm run engine` and `npm run build` make.
declare module "*.b64" {
  const text: string;
  export default text;
}
declare module "*/rates.json" {
  const rates: { date: string; usd: Record<string, number> };
  export default rates;
}
declare module "*/omasheet_obsidian_engine.js" {
  export interface Exports {
    memory: WebAssembly.Memory;
    alloc(length: number): number;
    ask(at: number, length: number): number;
    set_rates(at: number, length: number): number;
    running(): number;
    out_ptr(): number;
    out_len(): number;
  }
  export function start(module: WebAssembly.Module): Exports;
}
/** The app, linked by Emscripten: `npm run sheet`. */
declare module "*/build/sheet.cjs" {
  export default function start(config: object): Promise<object>;
}
