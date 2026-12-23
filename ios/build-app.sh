#!/bin/bash
# Build and bundle the app: build-app.sh sim | device
#
# The simulator bundle gets an ad-hoc signature, which needs no certificate.
# A device build stops at the unsigned bundle.
set -euo pipefail
HERE=$(cd "$(dirname "$0")" && pwd)
ROOT=$(dirname "$HERE")
CACHE=${CACHE:-$HOME/Library/Caches/omasheet-qt-ios}
# Rust with the iOS targets.
TOOLS=${TOOLS:-$HOME/Library/Caches/omasheet-ios-check}
KIND=${1:-sim}
case $KIND in
  sim) QT=$CACHE/qt-sim; TARGET=aarch64-apple-ios-sim; SDK=iphonesimulator; PLATFORM=iPhoneSimulator ;;
  device) QT=$CACHE/qt-device; TARGET=aarch64-apple-ios; SDK=iphoneos; PLATFORM=iPhoneOS ;;
  *) echo "sim or device"; exit 1 ;;
esac
RUST=$(echo "$TOOLS"/rustup/toolchains/*/bin)
export PATH=$RUST:/usr/bin:/bin:/usr/sbin:/sbin
export CARGO_TARGET_DIR=$CACHE/target
export QMAKE=$QT/bin/qmake
export IPHONEOS_DEPLOYMENT_TARGET=17.0
export OMASHEET_QT_LINK=$CACHE/link-$KIND

/usr/bin/python3 "$HERE/qt_link.py" "$QT" "$CACHE/qt-host" "$OMASHEET_QT_LINK" \
  "$ROOT"/omasheet-ui/qml/App.qml "$ROOT"/omasheet-ui/qml/Main.qml \
  "$ROOT"/omasheet-ui/qml/TouchBar.qml "$ROOT"/omasheet-ui/qml/TouchPad.qml
cd "$ROOT"
cargo build --release --target "$TARGET" -p omasheet-ui

APP=$CACHE/app-$KIND/OmasheetQt.app
mkdir -p "$APP/samples"
cp "$CARGO_TARGET_DIR/$TARGET/release/omasheet" "$APP/omasheet"
sed -e "s/@PLATFORM@/$PLATFORM/" -e "s/@SDK@/$SDK/" "$HERE/Info.plist" > "$APP/Info.plist"
plutil -convert binary1 "$APP/Info.plist"
cp "$HERE"/samples/*.omx "$APP/samples/"
if [ "$KIND" = sim ]; then codesign --force --sign - "$APP"; fi
du -sh "$APP"
echo "$APP"
