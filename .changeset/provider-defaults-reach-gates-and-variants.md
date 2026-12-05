---
'@zenmanage/react': minor
---

The provider's `defaults` collection now applies to `useVariant`, `FlagGate` and `withFlag` when you don't give them a default of their own. Before, their built-in `'control'` and `false` always won, so the collection never reached them.

If you pass `defaults` to `FlagsProvider`, check its entries before upgrading: for a flag that doesn't exist or can't be loaded, `useVariant(key)` now gives the entry instead of `'control'`, and a `true` entry now opens `FlagGate` and `withFlag` (or closes them with `invert`).

`useFlag` is unchanged: the default you pass to it wins over the collection, as in `@zenmanage/sdk`. The README now says so.
