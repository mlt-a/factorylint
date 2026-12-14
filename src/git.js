import { execFileSync } from 'node:child_process';

export function git(cwd, args, input) {
  return execFileSync('git', args, {
    cwd,
    input,
    encoding: 'utf8',
    // The default 1 MiB overflows on a long list of attestations or commits.
    maxBuffer: 1024 * 1024 * 1024,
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

export const REMOTE_OPTION = { type: 'string', default: 'origin' };

export function short(sha) {
  return sha.slice(0, 7);
}

const lines = (out) => (out === '' ? [] : out.split('\n'));

export function headSha(cwd) {
  const sha = revParse(cwd, 'HEAD');
  if (!sha) throw new Error('no commit: HEAD does not exist');
  return sha;
}

// `name` when the repository has such a remote, else undefined.
export function resolveRemote(cwd, name) {
  return lines(git(cwd, ['remote'])).includes(name) ? name : undefined;
}

// A commit with an empty tree, whose only parent is `parent`. Author and committer are the
// current git identity.
export function commitOnEmptyTree(cwd, parent, message) {
  const emptyTree = git(cwd, ['mktree'], '');
  return git(cwd, ['commit-tree', emptyTree, '-p', parent, '-m', message]);
}

export function updateRef(cwd, ref, sha) {
  git(cwd, ['update-ref', ref, sha]);
}

export function push(cwd, remote, refspec) {
  git(cwd, ['push', remote, refspec]);
}

export class RemoteUnreachable extends Error {
  constructor(remote, cause) {
    super(`could not fetch from ${remote}: ${cause.message}`, { cause });
  }
}

function onRemote(cwd, remote, args) {
  try {
    return git(cwd, args);
  } catch (e) {
    throw new RemoteUnreachable(remote, e);
  }
}

// A glob refspec matching nothing is not a failure.
export function fetch(cwd, remote, refspecs) {
  onRemote(cwd, remote, ['fetch', '--quiet', remote, ...refspecs]);
}

// Names of the remote's refs matching the patterns.
export function remoteRefs(cwd, remote, patterns) {
  return lines(onRemote(cwd, remote, ['ls-remote', '--refs', remote, ...patterns])).map((line) => line.split('\t')[1]);
}

// Names of the local refs under `prefix`.
export function refNames(cwd, prefix) {
  return lines(git(cwd, ['for-each-ref', '--format=%(refname)', prefix]));
}

// Refs under `prefix` with their object type, and for commits their parents and message.
export function listRefs(cwd, prefix) {
  const format = ['', '%(refname)', '%(objecttype)', '%(parent)', '%(contents)'];
  const fields = git(cwd, ['for-each-ref', `--format=${format.join('%00')}`, prefix]).split('\0').slice(1);
  const refs = [];
  for (let i = 0; i < fields.length; i += 4) {
    const [ref, type, parent, message] = fields.slice(i, i + 4);
    refs.push({ ref, type, parents: parent === '' ? [] : parent.split(' '), message });
  }
  return refs;
}

// Parents, subject and tree of a commit, in one process.
export function commitInfo(cwd, sha) {
  const [parents, subject, tree] = git(cwd, ['log', '-1', '--format=%P%n%s%n%T', sha]).split('\n');
  return { parents: parents === '' ? [] : parents.split(' '), subject, tree };
}

export function isAncestor(cwd, ancestor, descendant) {
  return tryGit(cwd, ['merge-base', '--is-ancestor', ancestor, descendant]) !== null;
}

// Tree of a conflict-free merge of two commits, or null when the merge has conflicts.
export function mergeTree(cwd, a, b) {
  const out = tryGit(cwd, ['merge-tree', '--write-tree', a, b]);
  return out === null ? null : out.split('\n')[0];
}

// A long list of revisions goes through `input` with `--stdin`: as arguments it overflows the
// argument size limit (E2BIG) on a big push.
export function revList(cwd, args, input) {
  return lines(git(cwd, ['rev-list', ...args], input));
}

// Every commit the first-parent walk of a pull request can visit: the chain above `base`,
// then the commit it grows from.
export function firstParentChain(cwd, base, head) {
  const chain = lines(tryGit(cwd, ['rev-list', '--first-parent', `${base}..${head}`]) ?? '');
  const below = revParse(cwd, `${chain.at(-1) ?? head}^`);
  return [...new Set([head, ...chain, ...(below ? [below] : [])])];
}
