import { useEffect, useMemo, useState } from 'react';
import type { Flag, FlagManager, FlagValue } from '@zenmanage/sdk';
import { useFlagsContext } from './context';
import type { UseFlagResult, UseVariantResult, WidenFlagValue } from './types';

interface Resolution<T> {
  key: string;
  manager: FlagManager;
  flag: Flag | null;
  value: T;
  error: Error | null;
}

function toError(error: unknown): Error {
  return error instanceof Error ? error : new Error(String(error));
}

function coerceValue<T extends FlagValue>(flag: Flag, defaultValue: T): WidenFlagValue<T> {
  // `isEnabled()`, not `asBool()`: `asBool()` is `true` for every string, number, and json flag,
  // so a flag of the wrong type would switch gated UI on.
  if (typeof defaultValue === 'boolean') {
    return flag.isEnabled() as WidenFlagValue<T>;
  }

  if (typeof defaultValue === 'number') {
    return flag.asNumber() as WidenFlagValue<T>;
  }

  if (typeof defaultValue === 'string') {
    return flag.asString() as WidenFlagValue<T>;
  }

  const json = flag.asJson();

  // `asJson()` gives `{}` for a flag without JSON, and a JSON flag may hold an object. Neither
  // can stand in for an array: the caller is typed to get one and may call `map` on it.
  if (Array.isArray(defaultValue) && !Array.isArray(json)) {
    return [] as unknown as WidenFlagValue<T>;
  }

  return json as WidenFlagValue<T>;
}

/**
 * Object and array defaults are usually written inline (`useFlag('ui', { theme: 'light' })`),
 * which is a new object every render. Comparing by content keeps the evaluation effect from
 * re-running, and re-rendering, forever.
 */
function useStableDefault<T extends FlagValue>(defaultValue: T): T {
  const signature = JSON.stringify(defaultValue);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  return useMemo(() => defaultValue, [signature]);
}

/**
 * `defaultValue` decides how the flag is read and what shows until it lands. With
 * `fromCollection` it isn't sent to the SDK, so the provider's `defaults` entry answers a
 * missing flag: the returned `flag` and usage reports then carry the entry as it is.
 */
function useEvaluation<T extends FlagValue>(
  key: string,
  defaultValue: T,
  fromCollection: boolean
): UseFlagResult<WidenFlagValue<T>> {
  const {
    manager,
    isLoading: providerLoading,
    error: providerError,
    revision,
    refresh,
    checkLoadError,
  } = useFlagsContext();
  const stableDefault = useStableDefault(defaultValue);
  const [resolution, setResolution] = useState<Resolution<WidenFlagValue<T>> | null>(null);

  useEffect(() => {
    // Wait for the provider's preload so every hook reads from the warm cache instead of each
    // triggering its own rules fetch. If the preload failed, `providerLoading` is false and
    // the hook settles on its default with the provider's error surfaced.
    if (providerLoading) {
      return undefined;
    }

    let isCurrent = true;

    manager.single(key, fromCollection ? undefined : stableDefault).then(
      (flag) => {
        if (isCurrent) {
          checkLoadError();
          setResolution({
            key,
            manager,
            flag,
            value: coerceValue(flag, stableDefault),
            error: null,
          });
        }
      },
      (error: unknown) => {
        if (isCurrent) {
          checkLoadError();
          setResolution({
            key,
            manager,
            flag: null,
            value: stableDefault as WidenFlagValue<T>,
            error: toError(error),
          });
        }
      }
    );

    return () => {
      isCurrent = false;
    };
  }, [manager, key, stableDefault, fromCollection, revision, providerLoading, checkLoadError]);

  // A result only counts for the key and manager that produced it. After either changes, the
  // previous result is ignored (never shown for the wrong key or context) until the new one
  // lands. A `revision` bump keeps the last value on screen while re-evaluating.
  const current =
    resolution !== null && resolution.key === key && resolution.manager === manager
      ? resolution
      : null;

  return {
    key,
    value: current ? current.value : (stableDefault as WidenFlagValue<T>),
    flag: current ? current.flag : null,
    isLoading: providerLoading || current === null,
    error: providerError ?? current?.error ?? null,
    refresh,
  };
}

export function useFlag<T extends FlagValue>(
  key: string,
  defaultValue: T
): UseFlagResult<WidenFlagValue<T>> {
  return useEvaluation(key, defaultValue, false);
}

/**
 * A read whose caller may name no default. A named one wins, as an inline default does in
 * `@zenmanage/sdk`. Otherwise the provider's `defaults` entry applies, then `builtIn`.
 */
function useOptionalDefault<T extends boolean | string>(
  key: string,
  defaultValue: T | undefined,
  builtIn: T,
  readEntry: (entry: FlagValue) => T
): UseFlagResult<WidenFlagValue<T>> {
  const { defaults } = useFlagsContext();
  const entry = defaultValue === undefined ? defaults?.get(key) : undefined;
  const fallback = defaultValue ?? (entry === undefined ? builtIn : readEntry(entry));

  return useEvaluation<T>(key, fallback, entry !== undefined);
}

/** The read behind `FlagGate` and `withFlag`. Only a boolean `true` entry opens one. */
export function useGateFlag(key: string, defaultValue?: boolean): UseFlagResult<boolean> {
  return useOptionalDefault<boolean>(key, defaultValue, false, (entry) => entry === true);
}

export function useVariant(key: string, defaultVariant?: string): UseVariantResult {
  const result = useOptionalDefault<string>(key, defaultVariant, 'control', (entry) =>
    typeof entry === 'string' ? entry : ''
  );

  return {
    key,
    variant: result.value,
    flag: result.flag,
    isLoading: result.isLoading,
    error: result.error,
    refresh: result.refresh,
  };
}
