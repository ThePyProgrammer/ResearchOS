# Agent instructions for ResearchOS

## Git and pull requests

- Treat `main` (or the repository's current default branch) as protected. Never commit, merge, rebase, or push changes directly to it, including fast-forward updates that would bypass a pull request. This also applies to documentation, setup scripts, and agent instructions.
- Fetch the default branch before starting a new issue or independent change. Create a fresh topic branch from the latest remote default branch. Preserve existing branches and unrelated local changes.
- Keep each pull request focused on one concern, follow `CONTRIBUTING.md`, run relevant tests, and review the diff before pushing the topic branch.
- Open a GitHub pull request against the default branch and link the corresponding issue using `Closes #N` when the PR completes that issue. Report the PR and validation results to the user.
- Leave the PR open for review until the user explicitly approves merging that PR. Require passing required checks and resolve conflicts through the topic branch. Use GitHub's PR merge operation for approved merges, never a local merge followed by a push to `main`.
- Verify the PR is marked merged and the expected changes are on the remote default branch. Let GitHub close linked issues through the merged PR. Do not close an unmerged PR or a linked issue as a substitute for merging the PR.
- Obtain explicit authorization before rewriting any published branch. If authorized, use a lease rather than an unconditional force push.
