# Installing this fork with Homebrew

This repository is its own Homebrew tap. The Homebrew copy is the one you use;
a checkout is the one you work on. Homebrew builds from a commit pinned in
`Formula/omasheet.rb`, never from your checkout, so nothing you do there
reaches the installed app until it is on `main` and you upgrade.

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

Push to `main`. The "Homebrew pin" workflow then points the formula at what you
pushed, in a commit of its own on `main`. When you want it installed:

```sh
brew update && brew upgrade omasheet
```

Nothing is installed until you run that. As the workflow commits to `main`, run
`git pull` in your checkout before you next push from it.

The version is the one in `Cargo.toml` followed by the number of commits, such
as `0.1.15.721`, so every pin counts as an upgrade. The pin does not wait for
CI.

To go back, revert the change itself on `main` and upgrade as usual. Reverting
only the pin does not last, as the push that does so moves it again.

The workflow runs `scripts/brew-pin`, which can also be run by hand: commit and
push the `Formula/omasheet.rb` it changes.
