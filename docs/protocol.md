# factorylint protocol v1

An attestation says that a named factory ran some steps on a commit. It is a git object plus a ref. Nothing else is needed to write or read one.

The attestation is declarative. It is not signed and not proof of quality.

## Attestation object

A commit, created by `git commit-tree`.

- Tree: the empty tree.
- Parent: exactly one, the full SHA of the attested commit.
- Author and committer: the git identity of whoever attests.
- Message: one JSON object.

```
tree 4b825dc642cb6eb9a060e54bf8d69288fbee4904
parent 3f2a...e91
author Jane Doe <jane@example.com> 1797254295 +0100
committer Jane Doe <jane@example.com> 1797254295 +0100

{"protocol":1,"tool":"factorylint@0.1.0","factory":"my-factory","steps":["review","verify"]}
```

JSON fields:

- `protocol`: the number `1`.
- `tool`: free text naming the writer, such as `factorylint@0.1.0`.
- `factory`: the factory name, equal to the name in the ref.
- `steps`: array of step names.

It is a commit and not an annotated tag because GitHub rejects an annotated tag under any ref outside `refs/tags`. A tag under `refs/tags` would be followed on fetch and listed by `git tag`.

The commit has the attested commit as its parent. Pushing the ref therefore sends the commit too, so the attestation can reach the remote before the branch does.

## Ref

```
refs/factorylint/<sha>/<factory>
```

- `<sha>`: the full SHA of the attested commit.
- `<factory>`: matches `^[a-z0-9][a-z0-9-]*$`.
- One ref per factory and per commit. Several factories can attest one commit.
- Re-attesting the same factory replaces its ref. A writer should keep the steps already there: read the current attestation, take the union of steps, write the new one.
- The ref is pushed with force, for that ref only.

## Vocabulary

Steps:

- Standard: `review`, `simplify`, `verify`, `test`.
- Free: `<factory>:<step>`, matching `^[a-z0-9-]+:[a-z0-9-]+$`, for example `atelier:grill`.
- Anything else is invalid.

Meaning of the standard steps:

- `review`: code review, by an AI or a human.
- `simplify`: a simplification pass.
- `verify`: lint, typecheck and tests are green.
- `test`: a functional or UI test.

## Reading

An attestation of commit `<sha>` is valid when all of this holds:

- The ref is `refs/factorylint/<sha>/<factory>` with a valid factory name.
- The ref points to a commit with exactly one parent, which is `<sha>`.
- The commit message is JSON, with `protocol` equal to `1`, `factory` equal to the factory of the ref and `steps` an array of valid steps.

Anything else is ignored.

For a commit:

- It is attested when at least one valid attestation exists.
- Its covered steps are the union of the `steps` of all its valid attestations.
- It is compliant when it is attested and every step of the configuration's `require` is covered.

## Configuration

`.factorylint.json` at the repository root. Schema: `schema/factorylint.schema.json`.

- `severity`: `warn` (default) annotates the run and passes. `error` fails the check.
- `require`: array of steps that the attestations of a commit must cover together. Default `["review"]`.
- `bypassLabel`: label that bypasses the check. Default `factorylint:skip`.

A missing file means the defaults.

## Check rules

A check decides whether a GitHub event passes. It first fetches the attestation refs of the commits it examines. A fetch that fails (remote missing, unreachable or refusing) is an error of the check, not an absence of attestations. A factory attests before it pushes the branch, because the check runs when the branch arrives.

### Pull request

Ready, not draft:

1. Draft: skipped.
2. `bypassLabel` among the labels: pass, with a notice naming who added the label last.
3. Start at the head commit of the pull request. For the current commit:
   - compliant: pass;
   - not compliant, not an ancestor of the base branch, with exactly two parents, the second one an ancestor of the base branch, and its tree equal to the tree of `git merge-tree --write-tree <parent1> <parent2>`: this is a clean merge of the base. Continue with the first parent;
   - anything else: fail, naming the commit.

### Update branch

The GitHub button "Update branch" merges the base branch into the pull request branch. It adds a merge commit that no factory attested. The clean-merge rule above accepts it: the merge changed nothing beyond the merge itself. A merge that resolved conflicts, or any other new commit, needs a new attestation.

### Push to the default branch

- Only when the pushed ref is the default branch.
- Commits examined: `before..after`, or `after` alone when `before` is null or unknown.
- A commit is conforming when it is compliant, or when GitHub links it to a pull request that was merged into the default branch. This accepts the squash, rebase and merge commits GitHub makes when it merges a pull request.
- A conforming commit also covers its ancestors among the examined commits.
- Any other commit, an ancestor of no conforming commit, fails.

### Failure and severity

The message lists the failing commits. For a pull request it gives two ways out: run the team's factory then re-run this check, or ask a maintainer for the bypass label. For a push it says to open a pull request, or to run the factory before pushing. It is also written to the job summary.

- `error`: failure exits 1, and so does an error of the check itself (including a failed fetch).
- `warn`: failure is annotated and exits 0. An error of the check itself is also annotated and exits 0.

## Raw git

Write an attestation. This is what `factorylint attest` does, except for merging earlier steps.

```sh
sha=$(git rev-parse HEAD)
factory=my-factory

attestation=$(git commit-tree "$(git mktree </dev/null)" -p "$sha" \
  -m '{"protocol":1,"tool":"manual","factory":"my-factory","steps":["review","verify"]}')

git update-ref "refs/factorylint/${sha}/${factory}" "$attestation"
git push origin "+refs/factorylint/${sha}/${factory}:refs/factorylint/${sha}/${factory}"
```

Read the attestations of a commit:

```sh
sha=$(git rev-parse HEAD)

git fetch origin "+refs/factorylint/${sha}/*:refs/factorylint/${sha}/*"
git for-each-ref "refs/factorylint/${sha}/"
git log -1 --format=%B "refs/factorylint/${sha}/my-factory"
```

The `fetch` exits 0 when the remote has no attestation for this commit: the refspec is a glob. A non-zero exit means the fetch failed, not that there is no attestation.

Test the clean-merge rule for a merge commit `m`:

```sh
git merge-tree --write-tree "${m}^1" "${m}^2"   # first line: the tree of a clean merge
git rev-parse "${m}^{tree}"                     # same value if nothing else changed
```
