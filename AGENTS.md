# factorylint

CLI Node, ESM, zero dependency. Attests that an AI factory ran on a commit, and checks it in CI.

- Spec: `docs/protocol.md`.
- All git calls go through `src/git.js`. Nowhere else spawns git.
- Protocol (tag format, ref name, vocabulary) lives in `src/attestation.js`. Do not duplicate it.
- Tool output (messages, templates, README) is in English.
- Tests use temporary repos and bare remotes under `os.tmpdir()`, with a local `user.name` and `user.email`.

## Finition

- Vérifier : `npm test`
