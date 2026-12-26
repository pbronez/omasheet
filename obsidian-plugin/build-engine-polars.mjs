// Builds the engine with Polars in it into build/, in place of the usual one:
// an experiment the plugin cannot load yet, see
// docs/research/polars-in-obsidian.md. `npm run engine`
// puts the usual one back. Needs what build-engine.mjs needs, and curl, tar
// and git. Polars is patched in engine/polars/patched/, not in the repository.
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { gzipSync } from "node:zlib";

const run = (cmd, args, options) => execFileSync(cmd, args, { stdio: "inherit", ...options });
const here = "engine/polars", patched = `${here}/patched`;
const target = process.env.CARGO_TARGET_DIR || `${here}/target`;
const name = "omasheet_obsidian_engine";
const lock = readFileSync("../Cargo.lock", "utf8");

rmSync(patched, { recursive: true, force: true });
mkdirSync(patched, { recursive: true });
for (const crate of ["polars-async", "polars-core", "polars-io"]) {
  const version = "0.55.2", file = `${crate}-${version}.crate`;
  const wanted = new RegExp(`name = "${crate}"\nversion = "${version}"\n.*\nchecksum = "(\\w+)"`).exec(lock)?.[1];
  if (!wanted) throw new Error(`Cargo.lock no longer has ${crate} ${version}: the patch needs another look`);
  run("curl", ["-sSfL", "-o", file, `https://static.crates.io/crates/${crate}/${file}`], { cwd: patched });
  const got = createHash("sha256").update(readFileSync(`${patched}/${file}`)).digest("hex");
  if (got !== wanted) throw new Error(`${file} is not the one in Cargo.lock`);
  run("tar", ["xzf", file], { cwd: patched });
}
run("git", ["apply", `--directory=${patched}`, `${here}/polars.patch`]);

run("cargo", ["build", "--release", "--locked", "--target", "wasm32-unknown-unknown", "--manifest-path", `${here}/Cargo.toml`, "--target-dir", target]);
mkdirSync("build", { recursive: true });
run(process.env.WASM_BINDGEN || "wasm-bindgen", ["--target", "web", "--out-dir", "build", `${target}/wasm32-unknown-unknown/release/${name}.wasm`]);
writeFileSync("build/engine.b64", gzipSync(readFileSync(`build/${name}_bg.wasm`), { level: 9 }).toString("base64"));
