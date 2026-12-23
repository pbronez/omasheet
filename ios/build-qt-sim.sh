#!/bin/bash
# Build the parts of Qt 6.12.0 the app needs, static, for the arm64 iOS
# simulator. The ready-made Qt for iOS has an x86_64 simulator half only.
#
# Wants, in $CACHE/dl, the 6.12.0 source archives of qtbase, qtshadertools,
# qtdeclarative and qtsvg, and ninja in $CACHE/venv. $HOSTQT_FROM is a
# ready-made Qt 6.12.0 for macOS (aqt install-qt mac desktop 6.12.0); it is
# cloned, not changed.
set -euo pipefail
CACHE=${CACHE:-$HOME/Library/Caches/omasheet-qt-ios}
HOSTQT_FROM=${HOSTQT_FROM:-$HOME/Library/Caches/omasheet-ios-check/qt/6.12.0/macos}
HOST=$CACHE/qt-host
SIM=$CACHE/qt-sim
export PATH=$CACHE/venv/bin:/opt/homebrew/bin:/usr/bin:/bin:/usr/sbin:/sbin
export CMAKE_BUILD_PARALLEL_LEVEL=${JOBS:-9}
cd "$CACHE"

for m in qtbase qtshadertools qtdeclarative qtsvg; do
  [ -d "src/$m" ] || { mkdir -p "src/$m"; tar xf "dl/$m-everywhere-src-6.12.0.tar.xz" -C "src/$m" --strip-components 1; }
done

[ -d "$HOST" ] || cp -cR "$HOSTQT_FROM" "$HOST"
if [ ! -x "$HOST/bin/qsb" ]; then
  mkdir -p build/host-shadertools && cd build/host-shadertools
  "$HOST/bin/qt-configure-module" "$CACHE/src/qtshadertools" -- -G Ninja
  cmake --build . && cmake --install . && cd "$CACHE"
fi

if [ ! -e "$SIM/bin/qt-cmake" ]; then
  mkdir -p build/sim-qtbase && cd build/sim-qtbase
  "$CACHE/src/qtbase/configure" -prefix "$SIM" -qt-host-path "$HOST" \
    -platform macx-ios-clang -sdk iphonesimulator -release -static -no-framework \
    -nomake tests -nomake examples -no-sql-sqlite -no-feature-printsupport \
    -- -G Ninja -DCMAKE_OSX_ARCHITECTURES=arm64
  cmake --build . && cmake --install . && cd "$CACHE"
fi

for m in qtshadertools qtsvg qtdeclarative; do
  [ -e "build/sim-$m/.installed" ] && continue
  mkdir -p "build/sim-$m" && cd "build/sim-$m"
  "$SIM/bin/qt-configure-module" "$CACHE/src/$m" -- -G Ninja
  cmake --build . && cmake --install . && touch .installed && cd "$CACHE"
done
echo "ALL DONE"
