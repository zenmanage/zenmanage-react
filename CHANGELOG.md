# @zenmanage/react

## [Unreleased]

### Minor Changes

- This package now needs `@zenmanage/sdk` 5.4.0 or later, so the peer dependency range is `^5.4.0` (it was `^5.3.0`). Update both together. (ZEN-2335)
- When a `refresh()` fails, hooks and components keep the values from the rules they already have. Before, they could fall back to your defaults. This comes with `@zenmanage/sdk` 5.4.0. (ZEN-2335)
- `isReady` stays `true` when the context or defaults change after a failed `refresh()`, because the rules from the earlier load still work. Before, it became `false`, which could hide content you show only when it is `true`. `error` is still set. (ZEN-2335)

## 3.3.1

### Patch Changes

- Updated the development dependencies `@types/react` (19.3.3 to 19.3.4), `eslint` (10.16.0 to 10.17.0), `@changesets/cli` (3.1.0 to 3.2.0) and `prettier` (3.10.2 to 3.10.3), in the smoke test app `typescript` (7.0.2 to 7.1.2) and `jsdom` (31.1.0 to 31.3.0), and the `changesets/action` action (2.1.2 to 2.2.0) that publishing uses. These updates don't change the code or what you install.

## 3.3.0

### Minor Changes

- Rules on a user's identifier and segment membership keep matching when the API hashes identifiers in the flag JSON. Nothing changes in your code: pass the raw identifier in the `FlagsProvider` context as before. This needs `@zenmanage/sdk` 5.3.0 or later, so the peer dependency range is now `^5.3.0` (it was `^4.0.0 || ^5.0.0`).

### Patch Changes

- Updated the development dependencies `eslint-config-prettier` (10.1.9 to 10.2.0), `@typescript-eslint/eslint-plugin` and `@typescript-eslint/parser` (8.74.0 to 8.76.0), `jsdom` (31.0.1 to 31.3.0) and `@types/node` (26.6.11 to 26.6.12), and in the smoke test app `@zenmanage/sdk` (now `^5.2.1`) and `jsdom` (31.0.1 to 31.1.0). These updates don't change the code or what you install.

## 3.2.1

### Patch Changes

- Updated the development dependency `prettier` (3.10.1 to 3.10.2) and the `actions/setup-node` action (7.1.0 to 7.2.0) that CI and publishing use. These updates don't change the code or what you install.

## 3.2.0

### Minor Changes

- 8a01467: A rules load that fails is now reported. When `@zenmanage/sdk` can't load the rules (the API answers 500, say), `error` is set on the provider and on every hook, and `onError` is called once for that failure. Before, `error` stayed `null`, `onError` was never called and `isReady` was `true`, so a failed load looked the same as an environment with no flags. Hooks and components still serve their defaults, loading ends, and nothing throws while rendering. This covers the preload, a load that a hook's first read makes when `preload` is off, and the reload a read makes after `cacheTtl` has passed. A later load that works clears `error`. `isReady` is `false` when the preload failed; a failed lazy load, reload or `refresh()` sets `error` and leaves `isReady` as it was.

  This needs `@zenmanage/sdk` 5.2.0 or later. With an older release the defaults are served and the failure goes unreported, as before.

  If you show an error state or send `onError` to a monitoring service, expect to see it now when the API is down.

## 3.1.0

### Minor Changes

- 67e73ca: The provider's `defaults` collection now applies to `useVariant`, `FlagGate` and `withFlag` when you don't give them a default of their own. Before, their built-in `'control'` and `false` always won, so the collection never reached them.

  If you pass `defaults` to `FlagsProvider`, check its entries before upgrading: for a flag that doesn't exist or can't be loaded, `useVariant(key)` now gives the entry instead of `'control'`, and a `true` entry now opens `FlagGate` and `withFlag` (or closes them with `invert`).

  `useFlag` is unchanged: the default you pass to it wins over the collection, as in `@zenmanage/sdk`. The README now says so.

## 3.0.1

### Patch Changes

- Updated the development dependencies `@changesets/cli` (3.0.3 to 3.1.0), `globals` (17.14.0 to 17.15.0) and `eslint-config-prettier` (10.1.8 to 10.1.9), and the transitive `minimatch` (11.0.9 to 11.0.10), which clears a low `minimatch` advisory in the development tree. These updates don't change the code or what you install.

## 3.0.0

### Major Changes

- ed19587: Require Node.js 22 or later. Node.js 18 and 20 are end-of-life and are no longer tested or listed in `engines`. The hooks and components behave as before.

  The build and test tools moved to tsup 9, Vitest 5 and jsdom 31. The generated type declarations now list type-only exports in a separate `export type { ... }` block; the types are the same.

### Patch Changes

- `@zenmanage/sdk` 5 is now supported. The peer dependency range is `^4.0.0 || ^5.0.0`.

## 2.0.0

### Major Changes

- 9ea69e4: **Breaking:** `@zenmanage/sdk` 4.0.0 or newer is now required, and each hook reads only the flag type that matches its default. Nothing is converted between types.

  | You call               | The flag is                | Before   | Now     |
  | ---------------------- | -------------------------- | -------- | ------- |
  | `useFlag(key, false)`  | a non-zero number          | `true`   | `false` |
  | `useFlag(key, false)`  | a non-empty string or json | `true`   | `false` |
  | `useVariant(key)`      | a boolean                  | `"true"` | `""`    |
  | `useFlag(key, 'text')` | a number holding `42`      | `"42"`   | `""`    |
  | `useFlag(key, 10)`     | a boolean set to `true`    | `1`      | `0`     |
  | `useFlag(key, 10)`     | a string holding `"42"`    | `42`     | `0`     |

  A boolean default is read with `isEnabled()`, so a flag that isn't a boolean reads as `false`, even when the default is `true`. `FlagGate` and `withFlag` follow the same rule: they stay closed for such a flag, and with `invert` they open. A flag that doesn't exist still returns your default, and boolean flags read through a boolean default are unchanged.

  An array default now always gives an array. A flag that holds no array reads as `[]`, where it used to give `{}` or the flag's JSON object.

  **Check this before upgrading.** Read each flag with a default of the flag's own type. If you call accessors on the returned `flag` yourself, they follow `@zenmanage/sdk` 4.0.0: `asBool()` is `true` for every string, number, and json flag, including a number flag holding `0`. Use `flag.isEnabled()` for booleans.

### Patch Changes

- 5b70e9b: Build and type-check with TypeScript 7. The generated type declarations now list type-only exports in one `export type { ... }` block instead of inline `type` modifiers; the types themselves are the same. Development dependency updates: `typescript-eslint`, `eslint`, `@types/node`, `@types/react`, and the smoke app's `@testing-library/react`, `form-data` and `ws`.

## 1.1.0

Maintenance release. Dev dependency updates: `@types/node` 20 to 26 (a major version of a development dependency), `typescript-eslint`, `prettier` and the smoke app's `vitest`. No changes to the public API or runtime behavior.

## 1.0.2

Maintenance release. Dev dependency updates (typescript-eslint). No changes to the public API or runtime behavior.

## 1.0.1

Maintenance release. Dependency, lint, and tooling updates, plus README badges. No changes to the public API or runtime behavior.

## 1.0.0

First public release. The API below is the 1.0 surface, and semantic versioning applies from here. The Changed, Removed, and Fixed entries are relative to the internal 0.1.0 snapshot.

### Added

- `FlagsProvider`, `useFlag`, `useVariant`, `useFlagsContext`, `withFlag`, and `FlagGate`.
- JSON flags. Pass an object or array as the default to `useFlag` and read the flag's JSON value.
- `FlagsProvider` identifies itself to the API as `zenmanage-react/<version>` instead of the base SDK's `zenmanage-javascript`. This relies on `ConfigBuilder.withClientAgent()` from `@zenmanage/sdk` 3.5.0.
- The built files start with `'use client'`, so the package can be imported from a Next.js App Router layout or page.
- The package ships separate type declarations for ESM and CJS (`index.d.ts` and `index.d.cts`) and is marked `sideEffects: false`.

### Changed

- `@zenmanage/sdk` 3.5.0 or newer is now required.
- `react-dom` is no longer a peer dependency. Nothing in this package imports it.
- `useFlag('k', false).value` is typed `boolean`, and `useFlag('k', 'control').value` is `string`. Before, the literal default leaked into the type (`false`, `'control'`), which made `if (value)` narrow to `never`.
- `useFlag` and `useVariant` don't evaluate until the provider's preload finishes, so every hook reads from the same cache. Before, each hook could trigger its own rules fetch.
- A result only counts for the key and context that produced it. Before, switching `key` showed the old key's value until the new one loaded, and a slow response for the old key could overwrite the new one.
- `refresh()` re-fetches rules from the API and re-evaluates every mounted hook. Before, the hook's `refresh()` re-read the cache and the provider's `refresh()` didn't reach mounted hooks. A refresh no longer sets `isLoading`, so `FlagGate` and `withFlag` keep their children mounted while it runs.
- `FlagsProvider` compares `context` and `defaults` by content, and reads `onError` through a ref. An inline `onError`, or an equal-but-new `Context` on each render, no longer restarts loading and flashes every gated component.
- Inline object and array defaults (`useFlag('ui', { theme: 'light' })`) are compared by content. Before, they re-ran the evaluation on every render without end.
- The provider reports `isLoading: true` from its first render when preloading, and `isReady: true` from its first render when not.
- `withFlag`'s `defaultValue` option is typed `boolean`.
- Declarations no longer use the global `JSX` namespace, which `@types/react` 19 removed. Examples and README snippets no longer annotate return types with it.

### Removed

- `useBooleanFlag`. It did the same thing as `useFlag(key, false)`.

### Fixed

- Hooks stayed in `isLoading` forever after a failed preload. They now settle on their default with the error set.

## 0.1.0

### Added

- Initial React SDK package structure for Zenmanage.
- `FlagsProvider` for SDK initialization and context wiring.
- `useFlag(key, defaultValue)` hook.
- `useVariant(key)` hook.
- `useBooleanFlag(key)` helper hook.
- `withFlag(key, options)` higher-order component.
- `FlagGate` component for declarative flag-gated rendering.
- Comprehensive tests with strict coverage thresholds.
- CI pipeline, examples, and publishing documentation.
