// Builds the engine for WebAssembly into build/. Needs the Rust target
// wasm32-unknown-unknown and wasm-bindgen 0.2.130, or WASM_BINDGEN with its path.
import { execFileSync } from "node:child_process";
import { appendFileSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { gzipSync } from "node:zlib";

const run = (cmd, args) => execFileSync(cmd, args, { stdio: "inherit" });
const target = process.env.CARGO_TARGET_DIR || "engine/target";
const name = "omasheet_obsidian_engine";
run("cargo", ["build", "--release", "--target", "wasm32-unknown-unknown", "--manifest-path", "engine/Cargo.toml", "--target-dir", target]);
mkdirSync("build", { recursive: true });
run(process.env.WASM_BINDGEN || "wasm-bindgen", ["--target", "web", "--no-typescript", "--out-dir", "build", `${target}/wasm32-unknown-unknown/release/${name}.wasm`]);
writeFileSync("build/engine.b64", gzipSync(readFileSync(`build/${name}_bg.wasm`), { level: 9 }).toString("base64"));

// wasm-bindgen starts a module once. The plugin starts it again after a formula has used up its memory.
appendFileSync(`build/${name}.js`, `
export function start(module) {
    return __wbg_finalize_init(new WebAssembly.Instance(module, __wbg_get_imports()), module);
}
`);
