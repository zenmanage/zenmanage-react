---
'@zenmanage/react': minor
---

A rules load that fails is now reported. When `@zenmanage/sdk` can't load the rules (the API answers 500, say), `error` is set on the provider and on every hook, and `onError` is called once for that failure. Before, `error` stayed `null`, `onError` was never called and `isReady` was `true`, so a failed load looked the same as an environment with no flags. Hooks and components still serve their defaults, loading ends, and nothing throws while rendering. This covers the preload, a load that a hook's first read makes when `preload` is off, and the reload a read makes after `cacheTtl` has passed. A later load that works clears `error`. `isReady` is `false` when the preload failed; a failed lazy load, reload or `refresh()` sets `error` and leaves `isReady` as it was.

This needs `@zenmanage/sdk` 5.2.0 or later. With an older release the defaults are served and the failure goes unreported, as before.

If you show an error state or send `onError` to a monitoring service, expect to see it now when the API is down.
