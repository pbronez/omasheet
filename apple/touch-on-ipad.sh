#!/bin/sh
# Runs the web grid's touch tests on a connected iPad or iPhone, and plays the
# other program that changes the file meanwhile. Keep the device unlocked, and
# install the app with time-web-on-ipad.sh first. Pictures are in the result.
#
#   apple/touch-on-ipad.sh <device identifier> <hardware id> <team id> <build folder> [test]
set -u
device=$1 udid=$2 team=$3 build=$4 only=${5:-}
here=$(cd "$(dirname "$0")" && pwd)
files="--domain-type appDataContainer --domain-identifier local.omasheet.prototype.web"
log="$build/touch.log"
put() { xcrun devicectl device copy to --device "$device" $files --source "$1" --destination Documents/task.omx > /dev/null 2>&1 || echo "FAIL copy to the device"; }
get() { rm -f "$build/got.omx"; xcrun devicectl device copy from --device "$device" $files --source Documents/task.omx --destination "$build/got.omx" > /dev/null 2>&1 || echo "FAIL copy from the device"; }

put "$here/samples/long.omx"
rm -rf "$build/touch.xcresult"; : > "$log"
rm -rf "$build/touch/Build/Products"
xcodebuild build-for-testing -project "$here/WebApp/TouchTests/Omasheet-Touch.xcodeproj" -scheme TouchTests \
    -destination "id=$udid" -derivedDataPath "$build/touch" -quiet \
    CODE_SIGN_STYLE=Automatic CODE_SIGN_IDENTITY="Apple Development" DEVELOPMENT_TEAM="$team" || exit 1
run=$(ls "$build"/touch/Build/Products/*.xctestrun)
# With this, Xcode tries an install that only Apple's own devices allow.
plutil -remove TestConfigurations.0.TestTargets.0.DSTROOTPath "$run"
plutil -replace TestConfigurations.0.TestTargets.0.SystemAttachmentLifetime -string keepAlways "$run"
TEST_RUNNER_REMOTE=1 xcodebuild test-without-building -xctestrun "$run" \
    -destination "id=$udid" -resultBundlePath "$build/touch.xcresult" \
    ${only:+"-only-testing:TouchTests/TouchTests/$only"} > "$log" 2>&1 &
test=$!
done=0
while kill -0 $test 2>/dev/null; do
    line=$(grep -o 'MARK .*' "$log" | sed -n "$((done + 1))p")
    if [ -z "$line" ]; then sleep 0.3; continue; fi
    done=$((done + 1))
    set -- $line
    get
    case $2 in
    outside) awk -v a="$3" -v b="$4" '!n && sub(a, b) { n = 1 } 1' "$build/got.omx" > "$build/theirs.omx"; put "$build/theirs.omx" ;;
    check) if grep -q "$3" "$build/got.omx" && ! grep -q "$4" "$build/got.omx"; then echo "pass $line"; else echo "FAIL $line"; fi ;;
    esac
done
wait $test; echo "tests ended with $?"
grep -E "error:|Test Case.*(passed|failed|skipped)" "$log"
