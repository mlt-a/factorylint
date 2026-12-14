# factorylint

ESLint for your AI factory.

Your team has a process that AI-written code goes through: a review pass, a simplify pass, tests. Sometimes someone pushes without it, often without knowing. factorylint makes that visible. The factory records an attestation on the commit. CI checks that the commit has one.

## What it does

- `attest` records, in git, that a named factory ran some steps on a commit.
- `status` tells you (or your agent) whether HEAD is attested and which required steps are missing.
- `check` runs in GitHub Actions. It flags a ready pull request, or a push to the default branch, whose commits are not attested.
- It works with any agent and any factory. It only needs a factory name and a list of steps.
- A bypass is allowed and traced: a maintainer adds a label, the check goes green, the run names who added it.

## What it does not do

- It does not run your factory, review code, or run tests.
- It is not proof of quality. An attestation says that a process claims to have run. It does not say the code is good.
- It is declarative and forgeable, like `eslint-disable`. Anyone who can push can attest. It catches the accidental skip, not a determined one.
- It does not block by default. The default severity is `warn`.
- It supports GitHub only. The attestation itself is plain git, so other hosts can be added.

## Install

In a repository with a GitHub remote:

```sh
npx factorylint init
```

`init` writes, and never overwrites what already exists:

- `.factorylint.json`, with the defaults and a `$schema` link.
- `.github/workflows/factorylint.yml`, which runs `mlt-a/factorylint@v0` on pull requests and on pushes to the default branch.
- A section in `AGENTS.md`, between `<!-- factorylint:start -->` and `<!-- factorylint:end -->`. It is replaced when it exists. It tells agents to run `npx factorylint status` before a push or before marking a pull request ready.
- The line `@AGENTS.md` in `CLAUDE.md`, if that file exists without it.

Commit these files. From then on, attestations are the only missing piece.

## Attest from your factory

Add one line at the end of your factory, after its steps are green and after the last commit, and before you push the branch:

```sh
npx factorylint attest --by my-factory --steps review,verify
```

It attests HEAD and pushes the attestation to `origin`. Attest before pushing the branch: the check runs as soon as the branch arrives. Options:

- `--by <factory>`: factory name, lowercase letters, digits and dashes.
- `--steps <a,b>`: steps the factory ran on this commit.
- `--remote <name>`: remote to push to. Default `origin`.
- `--no-push`: keep the attestation local.

Attesting the same factory again on the same commit adds steps to the earlier ones. Several factories can attest one commit. Their steps are combined.

Any new commit needs a new attestation, because an attestation covers one commit. No Node on the machine? [docs/protocol.md](docs/protocol.md) gives the raw git commands.

### Steps

Four standard names:

- `review`: code review, by an AI or a human.
- `simplify`: a simplification pass.
- `verify`: lint, typecheck and tests are green.
- `test`: a functional or UI test.

A factory can add its own, written `<factory>:<step>`, for example `atelier:grill`. Anything else is an error.

## Check what an agent sees

```sh
npx factorylint status
```

It prints one short message and exits 0 when HEAD is compliant, 1 when not. `--json` prints the same facts as JSON. `--remote <name>` picks the remote to read attestations from.

`status` fetches the remote's attestations without overwriting a newer local one. If the remote cannot be reached, it says so in one line and uses the local attestations. If `<remote>/HEAD` exists, it also accepts a commit that only adds clean merges of the base branch to an attested commit (see Update branch below).

## Configure

`.factorylint.json`:

```json
{
  "$schema": "https://raw.githubusercontent.com/mlt-a/factorylint/main/schema/factorylint.schema.json",
  "severity": "warn",
  "require": ["review"],
  "bypassLabel": "factorylint:skip"
}
```

- `severity`: `warn` annotates the run and passes. `error` fails the check. Default `warn`.
- `require`: steps that the attestations of a commit must cover together. Default `["review"]`.
- `bypassLabel`: label that bypasses the check. Default `factorylint:skip`.

A missing file means these defaults. Unknown keys are rejected.

## Bypass

When skipping the factory is intended, a maintainer adds the `factorylint:skip` label (or your `bypassLabel`) to the pull request. The check passes and writes a notice: `bypassed by label factorylint:skip, added by @user`. The workflow listens to `labeled` and `unlabeled`, so the check reruns.

If GitHub does not show who added the label, the notice says `unknown`.

## Run in CI

`init` writes the workflow. By hand:

```yaml
name: factorylint
on:
  pull_request:
    types: [opened, synchronize, reopened, ready_for_review, labeled, unlabeled]
  push:
    branches: [main]
permissions:
  contents: read
  pull-requests: read
jobs:
  factorylint:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
        with:
          fetch-depth: 0
      - uses: mlt-a/factorylint@v0
        env:
          GITHUB_TOKEN: ${{ secrets.GITHUB_TOKEN }}
```

`fetch-depth: 0` is required: the check walks history. The Action runs `factorylint check`, which reads the event from `GITHUB_EVENT_NAME` and `GITHUB_EVENT_PATH`. Other events pass silently. On failure the message is also written to the job summary.

### Pull requests

1. A draft is skipped.
2. The bypass label passes, with a notice.
3. Otherwise the check starts at the head commit of the pull request. It passes if that commit is attested and the attestations cover `require`.
4. If the head is not attested, but it is a clean merge of the base branch into the branch, the check continues with the first parent. Any other case fails.

### Pushes to the default branch

Each new commit must be attested, or come from a pull request merged into the default branch. A conforming commit also covers its ancestors in the push: a merge commit or a squash commit vouches for the commits of its pull request. Only the commits that are an ancestor of no conforming commit of the push are listed in the failure.

### Failure

The message says what is missing and gives two ways out: run the team's factory, then re-run this check, or ask a maintainer for the bypass label. With `severity: error` the check fails and the job exits 1. With `warn` it writes a warning and passes.

In `warn`, an error of the check itself (GitHub API down, no token, unreadable event, attestations that cannot be fetched from the remote) also becomes a warning and passes. In `error`, it fails the job.

## FAQ

**Why are drafts skipped?**
A draft is work in progress. Factories typically run when the work is ready, so the check runs when the pull request becomes ready, and again on every push after that.

**What is "Update branch"?**
The GitHub button that merges the base branch into your pull request branch. It adds a merge commit that no factory attested. factorylint accepts it when the merge is clean: the second parent is already in the base branch, and the merge result equals what `git merge-tree` computes from the two parents. A merge that resolved conflicts, or any other new commit, needs a new attestation.

**What happens on a push to main?**
Only for the default branch. Squash, rebase and merge commits made by GitHub when a pull request is merged are accepted, because GitHub links them to a merged pull request. A direct push is accepted if the commit is attested.

**Does the attestation live in my branches?**
No. It is a ref under `refs/factorylint/<sha>/<factory>`, outside `refs/heads` and `refs/tags`. It does not show in the branch list or in the tag list.

**Can I use it without GitHub Actions?**
`attest` and `status` only use git. `check` needs the GitHub event and API.

## Known limits

- Pull requests from forks are not seen. The attestation is pushed to the fork, not to the base repository, so the check cannot read it. v1 does not cover them.
- GitHub only.
- Attestations are not signed. Anyone with push access can write one.

## Protocol

The attestation format is documented in [docs/protocol.md](docs/protocol.md). It can be implemented without this CLI.

## License

MIT
