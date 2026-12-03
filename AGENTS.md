# Repository maintenance

The canonical GitHub repository is `moyunseclab/Gatyusha` (`origin`).

## GitHub synchronization and releases

- Each batch of changes synchronized to GitHub `main` must have a new published
  GitHub Release. Creating a commit or pushing a branch alone does not complete
  a synchronization request.
- Inspect local changes, remote `main`, existing tags and releases before
  publishing. Preserve unrelated local changes and runtime data.
- Start at `v0.1.0`. Increment the patch version for fixes or documentation,
  the minor version for new features, and the major version for breaking changes.
  Check the remote versions each time; never overwrite a published release tag.
- Update `CHANGELOG.md` with the release date, concrete user-visible changes and
  validation performed. Distinguish source changes, verified behavior and deployment.
- Publish a non-draft release using the verified commit SHA, with the corresponding
  changelog entry as its release notes. Use existing authentication without printing
  or storing credentials in the repository.
- Verify the published release, tag commit and remote `main`; provide the release
  link when reporting completion. If publication fails, report synchronization as
  incomplete and explain the actual error.
- If no changes need pushing and the current commit already has a release, report
  the existing release rather than creating another release for identical content.
