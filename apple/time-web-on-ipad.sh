#!/bin/sh
# Builds the web grid prototype, installs it on a connected iPad or iPhone, and
# times scrolling and edits there. Keep the device unlocked while it runs.
#
#   apple/time-web-on-ipad.sh build <team id> <build folder>
#   apple/time-web-on-ipad.sh run <device> <build folder> [file.omx]
#
# "build" only signs, so the device needn't be there. Xcode may register the app
# with your developer team; the device must be registered already. "run" installs
# the app. <device> is a name or identifier from `xcrun devicectl list devices`.
# The file is copied to the app's Documents folder; without one it is big.omx.
set -eu
here=$(cd "$(dirname "$0")" && pwd)
app=local.omasheet.prototype.web

case $1 in
build)
    xcodebuild -project "$here/WebApp/Omasheet.xcodeproj" -scheme OmasheetMobile -configuration Release \
        -destination 'generic/platform=iOS' -derivedDataPath "$3" \
        DEVELOPMENT_TEAM="$2" -allowProvisioningUpdates -quiet build
    ;;
run)
    device=$2 build=$3 file=${4:-$3/big.omx}
    [ -f "$file" ] || python3 "$here/make-test-file.py" "$file"
    name=$(basename "$file")
    xcrun devicectl device install app --device "$device" "$build/Build/Products/Release-iphoneos/Omasheet Web.app"
    xcrun devicectl device copy to --device "$device" --domain-type appDataContainer --domain-identifier $app \
        --source "$file" --destination "Documents/$name"
    rm -f "$build/bench.json"
    xcrun devicectl device process launch --device "$device" --terminate-existing $app -- "Documents/$name" --bench
    # The app removes an old result when it starts, so if it needs longer than
    # this the next command fails.
    sleep 60
    xcrun devicectl device copy from --device "$device" --domain-type appDataContainer --domain-identifier $app \
        --source tmp/bench.json --destination "$build/bench.json"
    cat "$build/bench.json"
    ;;
esac
