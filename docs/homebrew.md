# Installing this fork with Homebrew

This repository is its own Homebrew tap. The Homebrew copy is the one you use;
a checkout is the one you work on. Homebrew builds from a commit pinned in
`Formula/omasheet.rb`, never from your checkout, so nothing you do there
reaches the installed app until you pin a new commit.

## Install

```sh
brew tap pbronez/omasheet https://github.com/pbronez/omasheet
brew install pbronez/omasheet/omasheet
ln -sfn "$(brew --prefix)/opt/omasheet/Omasheet.app" /Applications/Omasheet.app
```

It builds from source, against Homebrew's Qt.

Homebrew loads a formula from someone's own tap only once you trust it.
Installing it by its full name, as above, trusts this one formula, including
later versions of it. If Homebrew still refuses to load it, run
`brew trust --formula pbronez/omasheet/omasheet` first.

If you used `install.sh` before, remove what it installed first:
`/Applications/Omasheet.app` and `/usr/local/bin/omasheet`.

## Develop

```sh
cargo run --package omasheet-ui -- examples/budget.omx
```

That runs `target/debug/omasheet`. The `omasheet` on your PATH and the app in
Applications stay the Homebrew ones.

## Deploy

Once the work is merged and pushed to `main`:

```sh
scripts/brew-pin                  # or scripts/brew-pin COMMIT
git commit -m "Pin the Homebrew formula" Formula/omasheet.rb
git push
brew update && brew upgrade omasheet
```

The version is the one in `Cargo.toml` followed by the number of commits, such
as `0.1.15.721`, so every pin counts as an upgrade. To go back, revert the pin,
push, and run `brew update && brew reinstall omasheet`.

To try the tip of `main` without pinning it, use
`brew install --HEAD pbronez/omasheet/omasheet`.
