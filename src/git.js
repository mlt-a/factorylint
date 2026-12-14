import { execFileSync } from 'node:child_process';

export function git(cwd, args, input) {
  return execFileSync('git', args, {
    cwd,
    input,
    encoding: 'utf8',
    stdio: ['pipe', 'pipe', 'pipe'],
  }).replace(/\n$/, '');
}

export function tryGit(cwd, args) {
  try {
    return git(cwd, args);
  } catch {
    return null;
  }
}

export function repoRoot(cwd) {
  return git(cwd, ['rev-parse', '--show-toplevel']);
}

export function revParse(cwd, ref) {
  return tryGit(cwd, ['rev-parse', '--verify', '--quiet', `${ref}^{commit}`]);
}

export function hasRemote(cwd, name) {
  return git(cwd, ['remote']).split('\n').includes(name);
}

export function committerIdent(cwd) {
  return git(cwd, ['var', 'GIT_COMMITTER_IDENT']);
}

export function mktag(cwd, content) {
  return git(cwd, ['mktag'], content);
}

export function updateRef(cwd, ref, sha) {
  git(cwd, ['update-ref', ref, sha]);
}

export function push(cwd, remote, refspec) {
  git(cwd, ['push', remote, refspec]);
}

// A failed fetch is expected when the remote has no such refs, so it is not an error.
export function fetch(cwd, remote, refspec) {
  return tryGit(cwd, ['fetch', '--quiet', remote, refspec]) !== null;
}

export function listRefs(cwd, prefix) {
  const out = git(cwd, ['for-each-ref', '--format=%(refname) %(objecttype)', prefix]);
  return out === '' ? [] : out.split('\n').map((line) => line.split(' '));
}

export function catFile(cwd, ref) {
  return git(cwd, ['cat-file', '-p', ref]);
}
