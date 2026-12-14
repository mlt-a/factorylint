import { short } from './git.js';

// Why a commit is not accepted, or null when it is. Takes the result of `evaluate`.
export function problem({ attested, compliant, missing }) {
  if (compliant) return null;
  return attested
    ? `is attested but misses required steps: ${missing.join(', ')}`
    : 'is not attested by any factory';
}

export const describe = (sha, subject) => `${short(sha)} "${subject}"`;
