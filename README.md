# Zenmanage React SDK

[![CI](https://github.com/zenmanage/zenmanage-react/actions/workflows/ci.yml/badge.svg)](https://github.com/zenmanage/zenmanage-react/actions/workflows/ci.yml) [![Version](https://img.shields.io/npm/v/@zenmanage/react)](https://www.npmjs.com/package/@zenmanage/react) [![License](https://img.shields.io/github/license/zenmanage/zenmanage-react)](LICENSE) [![Codacy Badge](https://app.codacy.com/project/badge/Grade/58208d5047794cc5b1ad269eedc59567)](https://app.codacy.com/gh/zenmanage/zenmanage-react/dashboard?utm_source=gh&utm_medium=referral&utm_content=&utm_campaign=Badge_grade) [![TypeScript](https://img.shields.io/badge/TypeScript-Ready-blue.svg)](https://www.typescriptlang.org/)

React hooks and components for Zenmanage feature flags.

This package extends [`@zenmanage/sdk`](https://www.npmjs.com/package/@zenmanage/sdk) and adds React-native primitives:

- `FlagsProvider` for app-level initialization
- `useFlag(key, defaultValue)`
- `useVariant(key, defaultVariant?)`
- `withFlag(key, options)`
- `FlagGate` conditional rendering component

## Why This Package

- Minimal wrapper around [`@zenmanage/sdk`](https://www.npmjs.com/package/@zenmanage/sdk)
- Fully typed hooks for booleans, strings, numbers, and JSON
- Explicit loading and error states, so you decide how to handle both
- 92%+ test coverage, enforced in CI

## Installation

```bash
npm install @zenmanage/react @zenmanage/sdk react
```

Requires React 18.2 or newer (React 19 works too) and `@zenmanage/sdk` 5.4 or newer.

## Key Compatibility

- Browser/client runtime: use client keys prefixed with `cli_`
- Server/node runtime: use server keys prefixed with `srv_`
- Mobile keys (`mob_`) are not valid for this package

`@zenmanage/sdk` checks the key against the runtime it's running in, so a `cli_` key throws in Node.js and a `srv_` key throws in a browser. See [Server-Side Rendering](#server-side-rendering) if you render on the server.

## Quick Start

```tsx
import { FlagsProvider, useFlag } from '@zenmanage/react';

function CheckoutButton() {
  const { value: enabled, isLoading } = useFlag('new-checkout-button', false);

  if (isLoading) {
    return <button disabled>Loading...</button>;
  }

  return <button>{enabled ? 'Checkout (New)' : 'Checkout'}</button>;
}

export function App() {
  return (
    <FlagsProvider environmentToken="cli_your_client_key_here">
      <CheckoutButton />
    </FlagsProvider>
  );
}
```

## API

### `FlagsProvider`

Initializes the SDK and exposes a configured flag manager via React context.

```tsx
<FlagsProvider
  environmentToken="cli_your_client_key_here"
  cacheTtl={3600}
  enableUsageReporting={true}
  preload={true}
  onError={(error) => console.error(error)}
>
  <App />
</FlagsProvider>
```

Props:

- `client?`: existing `Zenmanage` client instance. When set, `environmentToken` and the other client options are ignored
- `environmentToken?`: token used to create an internal client
- `apiEndpoint?`: custom API base URL
- `cacheTtl?`: cache TTL in seconds
- `enableUsageReporting?`: usage reporting toggle
- `context?`: base `Context` to evaluate with
- `defaults?`: `DefaultsCollection` fallback values, used by reads that don't name a default of their own. See [Provider Defaults](#provider-defaults)
- `preload?`: preload all flags on mount (default: `true`)
- `onError?`: called once for each failed rules load or refresh. See [When The API Is Unreachable](#when-the-api-is-unreachable)

Pass either `client` or `environmentToken`. Without one, the provider throws.

Props don't need to be memoized. `context` and `defaults` are compared by content, and `onError` can be an inline function, so none of them restart loading when your component re-renders. Changing what's _in_ the `context` (a different user, say) does re-evaluate every flag, and hooks report `isLoading` until the new values land.

The internal client identifies itself to the API as `zenmanage-react`. If you pass your own `client`, it reports whatever agent you configured on it.

### `useFlag(key, defaultValue)`

Resolves and evaluates a single flag. The type of `defaultValue` decides how the flag is read: boolean, string, number, or a JSON object or array.

```tsx
const { value, flag, isLoading, error, refresh } = useFlag('checkout-v2', false);
```

- `value` is the default until the flag resolves, and again if evaluation fails
- `isLoading` is `true` until the first value for that key lands
- `error` is set when evaluation failed, the rules didn't load, or a `refresh()` failed. `value` falls back to your default in that case
- `refresh()` re-fetches rules from the API. Every mounted hook re-evaluates and keeps showing its last value while it does

`useFlag('k', false).value` is typed `boolean`, and `useFlag('k', 'control').value` is `string`. Not the literals `false` and `'control'`.

#### Reading a flag as a different type

Each kind of default reads only its own flag type. Nothing is converted:

| Type of default | Reads with    | A flag of any other type gives         |
| --------------- | ------------- | -------------------------------------- |
| boolean         | `isEnabled()` | `false`, even if the default is `true` |
| string          | `asString()`  | `""`                                   |
| number          | `asNumber()`  | `0`                                    |
| object          | `asJson()`    | `{}`                                   |
| array           | `asJson()`    | `[]`                                   |

An array default always gives an array, so a JSON flag that holds an object reads as `[]` too.

Your default covers a flag that doesn't exist or can't be evaluated. It doesn't cover a flag of the wrong type. `useVariant()` on a boolean flag returns `""`, and a number default on a string flag holding `"42"` returns `0`.

The `flag` returned by the hook is the SDK's own object. Note that its `asBool()` is `true` for every string, number, and json flag, whatever its value, so use `flag.isEnabled()` to ask whether a boolean flag is on.

#### JSON flags

Pass an object or array as the default to read a JSON flag. Type it with a generic when the default doesn't say enough:

```tsx
const { value: ui } = useFlag('ui-config', { theme: 'light', pageSize: 20 });
const { value: steps } = useFlag<string[]>('onboarding-steps', []);
```

Inline defaults are fine. They're compared by content, not identity.

### `useVariant(key, defaultVariant?)`

Convenience hook for A/B variants. Without a `defaultVariant`, the default is the [provider's `defaults`](#provider-defaults) entry for the key, or `'control'` if there is none.

```tsx
const { variant } = useVariant('checkout-flow', 'control');
```

### `withFlag(key, options)`

Higher-order component for feature-gated rendering. Without a `defaultValue` option, the default is the [provider's `defaults`](#provider-defaults) entry for the key, or `false` if there is none.

```tsx
const NewDashboard = () => <DashboardV2 />;

export default withFlag('dashboard-v2', {
  defaultValue: false,
  disabledFallback: <LegacyDashboard />,
})(NewDashboard);
```

### `FlagGate`

Declarative conditional rendering component. It takes its default the same way `withFlag` does, from the `defaultValue` prop or the provider's `defaults`. Like `withFlag`, it treats a flag that isn't a boolean as off, so with `invert` its children render.

```tsx
<FlagGate flagKey="beta-chat" disabledFallback={<LegacyChat />}>
  <BetaChat />
</FlagGate>
```

### Provider Defaults

A default covers a flag that doesn't exist, or can't be loaded. You can name one on each read, or collect them on the provider:

```tsx
import { DefaultsCollection } from '@zenmanage/sdk';

const defaults = DefaultsCollection.fromObject({
  'checkout-flow': 'one-page',
  'beta-chat': true,
});

<FlagsProvider environmentToken="cli_your_client_key_here" defaults={defaults}>
  <App />
</FlagsProvider>;
```

A default named on the read wins over the collection, as it does in `@zenmanage/sdk`:

| Read                                     | Default for a missing flag               |
| ---------------------------------------- | ---------------------------------------- |
| `useFlag(key, defaultValue)`             | `defaultValue`, always                   |
| `useVariant(key)`                        | the collection's entry, else `'control'` |
| `useVariant(key, 'a')`                   | `'a'`                                    |
| `FlagGate`, `withFlag` without a default | the collection's entry, else `false`     |
| `FlagGate`, `withFlag` with a default    | the default you gave                     |
| `useFlagsContext().manager.single(key)`  | the collection's entry, else it throws   |

An entry is read like a flag of its own type: for `useVariant`, an entry that isn't a string reads as `""`, and only a boolean `true` entry opens `FlagGate` or `withFlag`.

### `useFlagsContext()`

Returns the provider's state: `manager`, `client`, `isReady`, `isLoading`, `error`, and `refresh()`. Reach for it when you need the underlying `FlagManager`, or want to refresh from outside a flag hook.

```tsx
const { refresh } = useFlagsContext();
```

## Usage Patterns

### Context-Based Targeting

```tsx
import { Attribute, Context } from '@zenmanage/sdk';
import { FlagsProvider, useFlag } from '@zenmanage/react';

function PremiumBanner() {
  const { value } = useFlag('premium-banner', false);
  return value ? <div>Premium Banner</div> : null;
}

export function App({ user }: { user: { id: string; name: string; plan: string } }) {
  const context = new Context('user', user.name, user.id, [new Attribute('plan', [user.plan])]);

  return (
    <FlagsProvider environmentToken="cli_your_client_key_here" context={context}>
      <PremiumBanner />
    </FlagsProvider>
  );
}
```

The API can list the identifiers that rules and segments target as hashes, so a client key can't be used to read a list of your users' emails or IDs. Pass the identifier as it is, and don't hash it yourself: `@zenmanage/sdk` hashes the context's identifier the same way before it compares, so the rules match as they do without hashing. Hashing hides the list, not the people on it: the salt travels with the rules, so someone who already has an email or ID can check it against the file, and guessable identifiers (emails, sequential IDs) can be tested offline. Random IDs hold up; don't treat hashed identifiers as confidential.

### A/B Testing with `useVariant`

```tsx
function CheckoutExperience() {
  const { variant, isLoading } = useVariant('checkout-flow', 'control');

  if (isLoading) {
    return <p>Loading checkout...</p>;
  }

  if (variant === 'one-page') {
    return <OnePageCheckout />;
  }

  return <MultiPageCheckout />;
}
```

### When The API Is Unreachable

`@zenmanage/sdk` falls back to your defaults. Hooks and components resolve to their default, so a flag outage doesn't take your UI down. That's the default named on the read, or, for `useVariant`, `FlagGate` and `withFlag` without one, the entry in the provider's [`defaults`](#provider-defaults).

The failed load is reported, not thrown. `error` is set on the provider and on every hook, `onError` is called once for that failure, loading ends, and `isReady` stays `false`. This covers the preload, a load that a hook's first read makes when you turn `preload` off, and the reload that the next read makes after `cacheTtl` has passed. Only the preload sets `isReady` to `false`: a read that fails to load, or to reload, sets `error` and leaves `isReady` alone, because the hooks are already showing your defaults, or the old rules `@zenmanage/sdk` keeps serving. A later load that works clears `error` (and makes a provider whose preload failed ready).

After a failed load, `@zenmanage/sdk` waits 30 seconds (or `cacheTtl`, if that is shorter) before a read asks the API again. A new `context` or new `defaults` on the provider doesn't start another request during that wait. `refresh()` doesn't wait.

`refresh()` reports a failure the same way, and in addition it throws, so you can show a retry. It leaves `isReady` as it was, since the old rules are still served:

```tsx
const { refresh, error } = useFlagsContext();

if (error) {
  return <button onClick={() => refresh().catch(() => undefined)}>Retry</button>;
}
```

## Server-Side Rendering

On the server, effects don't run, so hooks render their defaults with `isLoading: true` and flags load after hydration in the browser. Two things to know:

- `@zenmanage/sdk` wants a `srv_` key in Node.js and a `cli_` key in the browser. Pass the server key when `typeof window === 'undefined'` and the client key in the browser. A `cli_` key on the server throws while rendering.
- Never ship a `srv_` key to the browser. Read it from a server-only environment variable.

If you need the real values in the first paint, fetch them on the server with `@zenmanage/sdk` and pass them down as props.

## Examples

See [examples/README.md](examples/README.md) for a full set of runnable examples matching the core SDK use-cases:

- `simple-flags.tsx`
- `context-based-flags.tsx`
- `ab-testing.tsx`
- `defaults.tsx`
- `caching.tsx`
- `percentage-rollouts.tsx`

## Development

```bash
npm install
npm run validate
```

Useful commands:

- `npm run lint`
- `npm run type-check`
- `npm run test:coverage`
- `npm run build`
- `npm run test:smoke`

## Storybook-Style Docs

Storybook-style docs for key rendering patterns are available in:

- [docs/storybook-style/README.md](docs/storybook-style/README.md)
- [docs/storybook-style/FlagGate.stories.mdx](docs/storybook-style/FlagGate.stories.mdx)
- [docs/storybook-style/withFlag.stories.mdx](docs/storybook-style/withFlag.stories.mdx)

## Smoke App

A local integration smoke app lives in `examples/smoke-app`. It installs the built package against React 18, the oldest version this package supports, and validates real usage of:

- `FlagsProvider`
- `useFlag` + `useVariant`
- `withFlag`
- `FlagGate`

Run it with:

```bash
npm run test:smoke
```

## Releases

Releases go out through Changesets via:

- `.changeset/config.json`
- `.github/workflows/release.yml`

See [CHANGELOG.md](CHANGELOG.md) for what changed in each version.

## License

MIT
