import { isDeepStrictEqual } from 'node:util';

// All policies report the same named regression. Decide only whether to include the path.
export const policies = {
  perSuite: () => true,
  paths: ({ edit, failure }) => {
    const paths = g => [g.head_sha, g.changed_files, g.untracked_files];
    return isDeepStrictEqual(paths(edit.git), paths(failure.git));
  },
  snapshot: ({ edit, failure }) => Boolean(edit.git.diff_sha256) &&
    edit.git.head_sha === failure.git.head_sha && edit.git.diff_sha256 === failure.git.diff_sha256,
  abstain: () => false,
};
