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

export function parents(cwd, sha) {
  return git(cwd, ['rev-list', '--parents', '-n', '1', sha]).split(' ').slice(1);
}

export function treeOf(cwd, sha) {
  return git(cwd, ['rev-parse', `${sha}^{tree}`]);
}

export function subject(cwd, sha) {
  return git(cwd, ['log', '-1', '--format=%s', sha]);
}

export function isAncestor(cwd, ancestor, descendant) {
  return tryGit(cwd, ['merge-base', '--is-ancestor', ancestor, descendant]) !== null;
}

// Tree of a conflict-free merge of two commits, or null when the merge has conflicts.
export function mergeTree(cwd, a, b) {
  const out = tryGit(cwd, ['merge-tree', '--write-tree', a, b]);
  return out === null ? null : out.split('\n')[0];
}

export function revList(cwd, range) {
  const out = git(cwd, ['rev-list', range]);
  return out === '' ? [] : out.split('\n');
}
