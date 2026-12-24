# Omasheet

## Branches

`integration` is where work gathers. Branch from it, and open pull requests against it.

`main` is what people install. Every push to it starts a signed Mac release, which needs GitHub's scarce Macs, and moves the Homebrew formula. So it only takes pull requests from `integration`, merged with a merge commit and never squashed, when the user asks for a release. It stays the default branch, because Homebrew reads that, so choose `integration` as the base yourself: GitHub offers `main`, or upstream's.

GitHub ignores `Closes #12` in a pull request that is not against `main`. Put it in a commit message, which closes the issue when `main` gets it, or close the issue by hand.

See `docs/homebrew.md` for how a release reaches people.

## Agent skills

### Issue tracker

Issues live in GitHub Issues on the fork, `pbronez/omasheet`, never on upstream `librasteve/omasheet`. See `docs/agents/issue-tracker.md`.

### Triage labels

The five default labels: `needs-triage`, `needs-info`, `ready-for-agent`, `ready-for-human`, `wontfix`. See `docs/agents/triage-labels.md`.

### Domain docs

Single-context: one `GLOSSARY.md` and `docs/adr/` at the repo root, shared by all the crates. See `docs/agents/domain.md`.
