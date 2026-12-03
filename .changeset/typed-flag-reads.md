---
'@zenmanage/react': major
---

**Breaking:** `@zenmanage/sdk` 4.0.0 or newer is now required, and each hook reads only the flag type that matches its default. Nothing is converted between types.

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
