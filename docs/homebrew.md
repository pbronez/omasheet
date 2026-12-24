# Installing with Homebrew

On a Mac, Homebrew can install this fork of Omasheet and keep it up to date.
There are two ways. Use one, not both:

| | `omasheet-app` (cask) | `omasheet` (formula) |
| --- | --- | --- |
| Best for | Most people | A macOS too old for the app |
| Installing and upgrading | Downloads the finished app | Compiles it on your Mac, in about 5 minutes on a fast one |
| Signed and notarized | Yes | No |
| Qt | Inside the app | Homebrew's |
| Needs | Apple silicon, and for now macOS 27.2 or later. Releases built on GitHub, once there are any, should need only macOS 15 | Apple silicon. On Intel, Homebrew has to compile Qt too, which takes hours |

## Install the app

```sh
brew tap pbronez/omasheet https://github.com/pbronez/omasheet
brew install --cask pbronez/omasheet/omasheet-app
```

That puts Omasheet in Applications and the `omasheet` command on your PATH. The
first line needs the address because this repository is its own Homebrew tap.

Homebrew loads a cask from someone's own tap only once you trust it, so the first
time it asks **Do you want to proceed with the trust change?** Answer `y` to trust
this one cask, including later versions of it. If Homebrew still refuses to load it, run
`brew trust --cask pbronez/omasheet/omasheet-app` first.

If you used `install.sh` before, remove what it installed first:
`/Applications/Omasheet.app` and `/usr/local/bin/omasheet`.

### Check it

```sh
omasheet eval '1/3 + 1/6'                       # 1/2
spctl --assess --verbose /Applications/Omasheet.app
```

The second asks macOS whether it accepts the app, and should say
`source=Notarized Developer ID`. Then open Omasheet from Applications, or give it
a file: `omasheet budget.omx`.

### Update

```sh
brew update && brew upgrade omasheet-app
```

Nothing changes on your Mac until you run that.

### Uninstall

```sh
brew uninstall --cask omasheet-app
brew untap pbronez/omasheet
```

Your files and settings stay.

### Move from the formula

Remove the formula and the link to it first, as both provide the `omasheet`
command. Your files and settings stay.

```sh
brew uninstall omasheet
[ -L /Applications/Omasheet.app ] && rm /Applications/Omasheet.app
brew update
brew install --cask pbronez/omasheet/omasheet-app
brew untrust --formula pbronez/omasheet/omasheet
```

The app has a different signature and bundle ID, so macOS may ask again for
permissions you gave the old one. Uninstalling the formula can also remove
what only it needed, such as Qt. If you build Omasheet from a checkout too, run
`brew install qt` to get that back.

## Build from source instead

```sh
brew tap pbronez/omasheet https://github.com/pbronez/omasheet
brew install pbronez/omasheet/omasheet
ln -sfn "$(brew --prefix)/opt/omasheet/Omasheet.app" /Applications/Omasheet.app
```

It builds the commit pinned in `Formula/omasheet.rb`, against Homebrew's Qt.
Trust works the same way, with `brew trust --formula pbronez/omasheet/omasheet`.
Update it with `brew update && brew upgrade omasheet`.

## Working on the fork

The rest is for whoever maintains the fork. The Homebrew copy is the one you use;
a checkout is the one you work on. Nothing you do in the checkout reaches the
installed app until it is on `main` and you upgrade.

### Develop

```sh
cargo run --package omasheet-ui -- examples/budget.omx
```

That runs `target/debug/omasheet`. The `omasheet` on your PATH and the app in
Applications stay the Homebrew ones.

### Deploy

Work goes to the `integration` branch, by pull request. That runs the tests and
nothing else. To put what has gathered there in people's hands, open a pull
request from `integration` to `main` and merge it with a merge commit, not a
squash, so that the two branches keep a common history.

Two workflows then each make a commit of their own on `main`:

- **Homebrew pin** points the formula at what you pushed, at once. It does not
  wait for the tests.
- **Mac release** builds, signs and notarizes the app, waits for the tests, and
  points the cask at it. Expect most of an hour, more when GitHub is short of
  Macs. If any step fails, the cask stays on the version before. See
  [signing.md](signing.md#signed-releases-from-github) for its settings, or
  [release from your own Mac](signing.md#releasing-from-your-mac) instead.

When you want it installed:

```sh
brew update && brew upgrade omasheet-app    # or omasheet, for the formula
```

Nothing is installed until you run that. The workflows' commits only touch
`Formula/` and `Casks/`, so `integration` does not need them. If you change
those files yourself, merge `main` into `integration` first.

The version is the one in `Cargo.toml` followed by the number of commits, such
as `0.1.15.721`, so every merge to `main` counts as an upgrade.

To go back, revert the change itself, on `integration` and then `main`, and
upgrade as usual. Reverting only the pin does not last, as the next push moves
it again.

The workflows run `scripts/brew-pin` and `scripts/cask-pin`, which can also be
run by hand: commit and push the file they change.
