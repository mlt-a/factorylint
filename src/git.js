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

// Throws when the remote cannot be reached. A glob refspec matching nothing is not a failure.
export function fetch(cwd, remote, refspecs) {
  git(cwd, ['fetch', '--quiet', remote, ...refspecs]);
}

// Names of the remote's refs matching the patterns. Throws when the remote cannot be reached.
export function remoteRefs(cwd, remote, patterns) {
  return lines(git(cwd, ['ls-remote', '--refs', remote, ...patterns])).map((line) => line.split('\t')[1]);
}

export function hasRef(cwd, ref) {
  return tryGit(cwd, ['rev-parse', '--verify', '--quiet', ref]) !== null;
}

// Refs under `prefix` with their type, and for tags the commit they point at and their message.
export function listTags(cwd, prefix) {
  const format = ['', '%(refname)', '%(objecttype)', '%(*objectname)', '%(*objecttype)', '%(contents)'];
  const fields = git(cwd, ['for-each-ref', `--format=${format.join('%00')}`, prefix]).split('\0').slice(1);
  const tags = [];
  for (let i = 0; i < fields.length; i += 5) {
    const [ref, type, target, targetType, message] = fields.slice(i, i + 5);
    tags.push({ ref, type, target, targetType, message });
  }
  return tags;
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

export function revList(cwd, range) {
  return lines(git(cwd, ['rev-list', range]));
}

// Commits reachable from any of `tips` and not from `exclude`.
export function reachableFrom(cwd, tips, exclude) {
  return lines(git(cwd, ['rev-list', '--stdin'], `${tips.join('\n')}\n^${exclude}\n`));
}

// Every commit the first-parent walk of a pull request can visit: the chain above `base`,
// then the commit it grows from.
export function firstParentChain(cwd, base, head) {
  const chain = lines(tryGit(cwd, ['rev-list', '--first-parent', `${base}..${head}`]) ?? '');
  const below = revParse(cwd, `${chain.at(-1) ?? head}^`);
  return [...new Set([head, ...chain, ...(below ? [below] : [])])];
}
