# Contributing

Thanks for your interest in contributing to the Zenmanage React SDK.

## Development Setup

```bash
npm install
npm run validate
```

Development needs Node 22.22.2 or later on the 22 line, or Node 24.15 or later. The test and build tools require it. The published package declares Node 22 or later.

## TypeScript 7

`tsc` (type-check) runs TypeScript 7, installed as the `@typescript/native` dev dependency. TypeScript 7 has no compiler API yet, so the tools that need one (typescript-eslint and the declaration build in tsup) get TypeScript 6 through `"typescript": "npm:@typescript/typescript6"`. That is why `package.json` has both. `npx tsc6` runs the TypeScript 6 compiler if you need to compare the two.

Lockfile: generate it with npm 10 (what Node 22 ships). Both npm 10 and npm 11 install from it; a lockfile written by npm 11 fails `npm ci` on npm 10.

## Branching

- Create feature branches from `main`
- Keep pull requests focused and small
- Include tests for behavior changes

## Quality Requirements

Before opening a pull request:

```bash
npm run format
npm run lint
npm run type-check
npm run test:coverage
npm run build
npm run test:smoke
```

## Testing Guidelines

- Add tests for all public API changes
- Add regression tests for bug fixes
- Keep coverage above configured thresholds

## Pull Request Checklist

- [ ] Code is formatted and lint-clean
- [ ] Type-check passes
- [ ] Tests pass with coverage
- [ ] README/docs are updated
- [ ] Changelog updated (if needed)

## Release Notes with Changesets

When your PR changes package behavior, add a changeset:

```bash
npm run changeset
```

This creates a file under `.changeset/` used by the automated release workflow.

If you write a `CHANGELOG.md` entry by hand instead, title the heading exactly `## X.Y.Z` with the real version in place of the placeholder (for example `## 1.0.0`): no brackets and no date. The release workflow copies the section with that heading into the GitHub Release, and falls back to the whole file when none matches.
