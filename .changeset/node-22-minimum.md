---
"@zenmanage/react": major
---

Require Node.js 22 or later. Node.js 18 and 20 are end-of-life and are no longer tested or listed in `engines`. The hooks and components behave as before.

The build and test tools moved to tsup 9, Vitest 5 and jsdom 31. The generated type declarations now list type-only exports in a separate `export type { ... }` block; the types are the same.
