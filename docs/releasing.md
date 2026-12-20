# EditNod release checks

Use Node.js 24 and npm at the repository root. These checks build and install local
tarballs. They do not require a publisher login or upload a package.

```sh
npm ci
npm run typecheck
npm test
npm run check:pack
npm run build --workspace=markdown-review
```

The pack check builds the React package first so a missing core build cannot hide
behind workspace aliases. It installs both tarballs outside the repository, runs a
review flow, checks the CSS export and type-checks the four package README examples
with TypeScript's strict settings. The temporary installation is removed afterwards.

## Before a public release

1. Confirm that the npm user or organization controls the `@editnod` scope and that
   the maintainer can publish public packages there. Check the intended account with
   `npm whoami --registry=https://registry.npmjs.org/`.
2. Verify the versions in both manifests and the UI package's exact dependency on
   `@editnod/core`. Update the lockfile if versions change. Date the changelog when
   the release is ready and check the documentation links on GitHub.
3. Publish the core package first. Once it is available, verify its exact version
   against the official registry and install it in an empty project. If the core
   version is already available, use it without republishing.
4. Publish the UI package only after the required core version is installable.
   In another empty project install just the UI package and its peers, then check
   that npm resolves the expected core version and that the CSS import works.

The package manifests target the public npm registry. The repository root and
examples are private. GitHub Actions runs checks and deploys the demo only.
