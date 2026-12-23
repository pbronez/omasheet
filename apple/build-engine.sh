#!/bin/sh
# Builds the Rust engine for Apple devices and generates its Swift interface,
# both into OmasheetKit. Needs Xcode, and rustup with these targets:
#
#   rustup target add aarch64-apple-ios aarch64-apple-ios-sim aarch64-apple-ios-macabi
#
# The first build takes about 5 minutes for each target. To build only some:
#
#   ./build-engine.sh aarch64-apple-darwin aarch64-apple-ios-sim
set -eu
cd "$(dirname "$0")"
targets=${*:-aarch64-apple-darwin aarch64-apple-ios-sim aarch64-apple-ios aarch64-apple-ios-macabi}
export MACOSX_DEPLOYMENT_TARGET=26.0 IPHONEOS_DEPLOYMENT_TARGET=26.0
out=${CARGO_TARGET_DIR:-$PWD/engine/target}
kit=OmasheetKit
made=$out/swift

for target in $targets; do
    cargo build --release --lib --manifest-path engine/Cargo.toml --target "$target"
done
first=${targets%% *}

# The interface is read from a built library, and is the same for them all.
cargo run --quiet --manifest-path bindgen/Cargo.toml -- \
    "$out/$first/release/libomasheet_apple.a" "$made" \
    --swift-sources --headers --modulemap --module-name omasheet_appleFFI --modulemap-filename module.modulemap
mkdir -p "$kit/Sources/OmasheetKit/Generated" "$made/include"
mv "$made/omasheet_apple.swift" "$kit/Sources/OmasheetKit/Generated/"
mv "$made/omasheet_appleFFI.h" "$made/module.modulemap" "$made/include/"

set --
for target in $targets; do
    set -- "$@" -library "$out/$target/release/libomasheet_apple.a" -headers "$made/include"
done
rm -rf "$kit/OmasheetEngine.xcframework"
xcodebuild -create-xcframework "$@" -output "$kit/OmasheetEngine.xcframework"
