// Builds the app for a tab of the full plugin: build/sheet.cjs and build/sheet.wasm.gz.
// Needs Emscripten 5.0.5 (EMSDK), Qt 6.12.1 built for it (QT_WASM, its folder),
// Rust's wasm32-unknown-emscripten target, cmake and ninja. See sheet/README.md.
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { copyFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { gzipSync } from "node:zlib";

const run = (cmd, args, options) => execFileSync(cmd, args, { stdio: "inherit", ...options });
const qt = process.env.QT_WASM;
if (!qt || !process.env.EMSDK) throw new Error("QT_WASM and EMSDK must name the folders of Qt and Emscripten");
const target = process.env.CARGO_TARGET_DIR || "sheet/target";

// Polars, patched as for the notes' engine: see engine/polars/polars.patch. Plotters takes every
// WebAssembly to be a web page of wasm-bindgen's, which Emscripten's is not.
const patched = "sheet/patched";
if (!existsSync(patched)) {
  mkdirSync(patched);
  const lock = readFileSync("../Cargo.lock", "utf8");
  for (const crate of ["polars-async", "polars-core", "polars-io", "plotters"]) {
    const version = crate === "plotters" ? "0.3.7" : "0.55.2", file = `${crate}-${version}.crate`;
    const wanted = new RegExp(`name = "${crate}"\nversion = "${version}"\n.*\nchecksum = "(\\w+)"`).exec(lock)?.[1];
    run("curl", ["-sSfL", "-o", file, `https://static.crates.io/crates/${crate}/${file}`], { cwd: patched });
    if (createHash("sha256").update(readFileSync(`${patched}/${file}`)).digest("hex") !== wanted) throw new Error(`${file} is not the one in Cargo.lock`);
    run("tar", ["xzf", file], { cwd: patched });
    rmSync(`${patched}/${file}`);
  }
  run("git", ["apply", `--directory=obsidian-plugin/${patched}`, "obsidian-plugin/engine/polars/polars.patch"], { cwd: ".." });
  const wasi = 'not(target_os = "wasi")', both = 'not(any(target_os = "wasi", target_os = "emscripten"))';
  for (const file of ["Cargo.toml", "src/element/image.rs", "src/style/font/mod.rs"]) {
    const path = `${patched}/plotters-0.3.7/${file}`;
    writeFileSync(path, readFileSync(path, "utf8").replaceAll(wasi, both));
  }
}

const env = { ...process.env, QMAKE: `${qt}/bin/qmake`, CXXFLAGS_wasm32_unknown_emscripten: "-DRUST_CXX_NO_EXCEPTIONS" };
run("cargo", ["build", "--release", "--target", "wasm32-unknown-emscripten", "--manifest-path", "sheet/Cargo.toml", "--target-dir", target], { env });
const lib = `${process.cwd()}/${target}/wasm32-unknown-emscripten/release/libomasheet_sheet.a`.replace(`${process.cwd()}//`, "/");
run(`${qt}/bin/qt-cmake`, ["-GNinja", "-S", "sheet/app", "-B", "build/sheet", "-DCMAKE_BUILD_TYPE=MinSizeRel", `-DRUST_LIB=${lib}`]);
run("cmake", ["--build", "build/sheet"]);
copyFileSync("build/sheet/omasheet.js", "build/sheet.cjs");
writeFileSync("build/sheet.wasm.gz", gzipSync(readFileSync("build/sheet/omasheet.wasm"), { level: 9 }));
