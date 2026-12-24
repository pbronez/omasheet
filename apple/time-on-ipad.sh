#!/bin/sh
# Builds the prototype, installs it on a connected iPad or iPhone, and times
# scrolling and edits there. Keep the device unlocked while it runs.
#
#   apple/time-on-ipad.sh <device> <team id> [build folder]
#
# <device> is a name or identifier from `xcrun devicectl list devices`. Xcode may
# register the device and the app with your developer team.
set -eu
device=$1 team=$2 build=${3:-$(mktemp -d)}
here=$(cd "$(dirname "$0")" && pwd)
app=local.omasheet.prototype

# Xcode registers a device only when it is the destination, by its hardware id.
xcrun devicectl list devices --json-output "$build/devices.json" > /dev/null
udid=$(python3 - "$build/devices.json" "$device" <<'EOF'
import json, sys
for d in json.load(open(sys.argv[1]))["result"]["devices"]:
    udid = d["hardwareProperties"].get("udid")
    if sys.argv[2] in (d["identifier"], udid, d["deviceProperties"].get("name")):
        print(udid)
EOF
)

xcodebuild -project "$here/App/Omasheet.xcodeproj" -scheme OmasheetMobile -configuration Release \
    -destination "id=$udid" -derivedDataPath "$build" \
    DEVELOPMENT_TEAM="$team" -allowProvisioningUpdates -allowProvisioningDeviceRegistration -quiet build
xcrun devicectl device install app --device "$device" "$build/Build/Products/Release-iphoneos/Omasheet Native.app"

python3 "$here/make-test-file.py" "$build/big.omx"
xcrun devicectl device copy to --device "$device" --domain-type appDataContainer --domain-identifier $app \
    --source "$build/big.omx" --destination Documents/big.omx
rm -f "$build/bench.json"
xcrun devicectl device process launch --device "$device" --terminate-existing $app -- Documents/big.omx --bench
# The app removes an old result when it starts, so if it needs longer than this
# the next command fails.
sleep 50
xcrun devicectl device copy from --device "$device" --domain-type appDataContainer --domain-identifier $app \
    --source tmp/bench.json --destination "$build/bench.json"
cat "$build/bench.json"
