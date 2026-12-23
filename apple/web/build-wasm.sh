#!/bin/sh
# Builds the WebAssembly engine into wasm/. Needs rustup's wasm32-unknown-unknown
# target and the wasm-bindgen program of the version in ../wasm/Cargo.lock.
set -eu
cd "$(dirname "$0")"
out=${CARGO_TARGET_DIR:-$PWD/../wasm/target}
CARGO_TARGET_DIR=$out cargo build --release --target wasm32-unknown-unknown --manifest-path ../wasm/Cargo.toml
wasm-bindgen --target web --out-dir wasm "$out/wasm32-unknown-unknown/release/omasheet_web.wasm"
npx wasm-opt -Os --enable-bulk-memory --enable-nontrapping-float-to-int --enable-sign-ext --enable-mutable-globals --enable-reference-types --enable-multivalue wasm/omasheet_web_bg.wasm -o wasm/omasheet_web_bg.wasm
echo '{"type":"module"}' > wasm/package.json
ls -l wasm/omasheet_web_bg.wasm
