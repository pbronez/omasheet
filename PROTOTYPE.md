# Prototype: today's Qt app on iPad and iPhone

Throwaway code for [issue 33](https://github.com/pbronez/omasheet/issues/33). Not for merging.

## Where this stopped

Paused at Peter's request on 2026-12-23, before stage 1 was reached. **The app has
not been built, bundled or started. No simulator was created, and there are no
screenshots or measurements.** The question the issue asks is still open.

### Done

- Qt 6.12.0 for the arm64 iOS simulator, static, from source: qtbase (with the
  `qios` platform plugin), qtshadertools and qtsvg are built and installed.
  qtdeclarative stopped at step 3735 of 4149, interrupted, with no error up to there.
- A host Qt 6.12.0 for macOS with shadertools added.
- The Rust crates the app is made of (all but `omasheet-ui`) build in release
  for `aarch64-apple-ios-sim`: 7 min 30 s, alongside the Qt build.
- Made-up test files, which the installed desktop `omasheet` 0.1.15 lints and
  calculates without errors: 40 rows, and 20,000 rows by 13 columns.

### Written, never compiled or run

- `omasheet-ui/src/ios.{rs,h,mm}`: reads and saves through `QFile`, which keeps
  the security-scoped access to files the user picks, inside `NSFileCoordinator`.
  The outside-change check and the write are one coordinated step.
- `omasheet-ui/qml/TouchPad.qml` (scroll, tap, pick, long press, pinch) and
  `TouchBar.qml` (open, undo, redo, plot, save, and formula characters).
- `ios/qt_link.py` (static plugins and QML modules), `ios/build-app.sh` (build and
  bundle, without Xcode or signing for a device), `ios/Info.plist`.

### Changes to upstream files

Lines are git's added and changed counts together.

| File | Lines | Why |
|---|---|---|
| `omasheet-ui/qml/Main.qml` | 52 | `touch` and `phone` flags; taller rows; room for the keyboard; loads the two touch files; file name and style buttons hidden where there is no room; plot takes the whole phone; narrower unsaved-changes box; no jump to the cursor while pinching |
| `omasheet-ui/qml/App.qml` | 18 | One window: a file opens in it; first launch opens the sample |
| `omasheet-ui/src/file.rs` | 36 | Reads and saves through `ios.rs` on iOS; path of the sample |
| `omasheet-ui/src/main.rs` | 15 | No command line on iOS |
| `omasheet-ui/src/icon.rs` | 4 | No hand-over to a running app on iOS |
| `omasheet-ui/build.rs`, `Cargo.toml` | 27 | Compiles the iOS helper, links Qt's static plugins |
| `omasheet-engine/src/rates.rs`, `tiles.rs` | 6 | No `curl` on iOS |

### Paths on Peter's Mac

- Worktree: `~/Repos/omasheet-qt-ios`, local branch `prototype/qt-ios`, from `5b75777`
- Everything built or downloaded (12 GB): `~/Library/Caches/omasheet-qt-ios`
  - `dl` Qt sources (checksums matched), `src` unpacked, `build` build folders
  - `qt-host` host Qt, `qt-sim` simulator Qt, `target` Cargo, `venv` Ninja, `logs`
- Read, not changed: `~/Library/Caches/omasheet-ios-check` (Rust 1.100.1 with the
  iOS targets, ready-made Qt 6.12.0)

### Commands used

```sh
ios/build-qt-sim.sh > ~/Library/Caches/omasheet-qt-ios/logs/qt-sim.log 2>&1
python3 ios/make_samples.py ios/samples

# The Rust crates, before Qt was ready
export PATH=$(echo ~/Library/Caches/omasheet-ios-check/rustup/toolchains/*/bin):/usr/bin:/bin
export CARGO_TARGET_DIR=~/Library/Caches/omasheet-qt-ios/target IPHONEOS_DEPLOYMENT_TARGET=17.0
cargo build --release --target aarch64-apple-ios-sim -p omasheet-cli -j 5
```

### Next step

1. Run `ios/build-qt-sim.sh` again. It skips what is installed and goes on with
   qtdeclarative from where Ninja stopped.
2. `python3 ios/make_samples.py ios/samples` (the 20,000-row file is not in git),
   then `ios/build-app.sh sim`. Expect compile and link errors: neither the script
   nor the code has run.
3. Create simulators "Omasheet Qt iPhone" and "Omasheet Qt iPad", install the
   bundle and take the stage 1 screenshots.

Not started: every test in stages 2 and 3, and the device build in stage 4.
`build-app.sh device` expects a Qt in `qt-device`, which does not exist yet.
