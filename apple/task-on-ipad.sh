#!/bin/sh
# Does the prototype's task by touch on a connected iPad or iPhone, and plays the
# other program that changes the file meanwhile. Run time-on-ipad.sh first.
#
#   apple/task-on-ipad.sh <device identifier> <hardware id> <team id> <build folder>
set -u
device=$1 udid=$2 team=$3 build=$4
here=$(cd "$(dirname "$0")" && pwd)
app=local.omasheet.prototype
files="--domain-type appDataContainer --domain-identifier $app"
log="$build/task.log"

put() { xcrun devicectl device copy to --device "$device" $files --source "$1" --destination Documents/task.omx > /dev/null 2>&1 || echo "FAIL copy to the device"; }
get() { rm -f "$build/got.omx"; xcrun devicectl device copy from --device "$device" $files --source Documents/task.omx --destination "$build/got.omx" > /dev/null 2>&1 || echo "FAIL copy from the device"; }
has() { if grep -q "$1" "$build/got.omx"; then echo "pass file has $1"; else echo "FAIL file lacks $1"; fi; }
lacks() { if grep -q "$1" "$build/got.omx"; then echo "FAIL file has $1"; else echo "pass file lacks $1"; fi; }
mark() { n=0; until grep -q "MARK $1" "$log"; do kill -0 $test 2>/dev/null || return 1; sleep 0.3; done; }

python3 "$here/make-test-file.py" "$build/task.omx"
put "$build/task.omx"
rm -rf "$build/task.xcresult"; : > "$log"
xcodebuild -project "$here/App/Omasheet.xcodeproj" -scheme OmasheetTask -destination "id=$udid" \
    -derivedDataPath "$build" -resultBundlePath "$build/task.xcresult" DEVELOPMENT_TEAM="$team" \
    test-without-building > "$log" 2>&1 &
test=$!

mark clean && { get; has "mine one"
    sed 's/note 39 /THEIRS1 /' "$build/got.omx" > "$build/theirs.omx"; put "$build/theirs.omx"; }
mark conflict && { sleep 3; sed 's/note 61 /THEIRS2 /' "$build/theirs.omx" > "$build/theirs2.omx"; put "$build/theirs2.omx"; }
mark asked && { get; has THEIRS2; }
mark kept && { get; lacks THEIRS2; has "mine [0-9]"; }
wait $test; echo "tests ended with $?"
grep -E "error:|Test Case.*(passed|failed)|TEST" "$log"
