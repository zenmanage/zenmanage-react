import { useCallback, useEffect, useMemo, useRef, useState, type ReactElement } from 'react';
import { ConfigBuilder, DefaultsCollection, Zenmanage } from '@zenmanage/sdk';
import type { Context } from '@zenmanage/sdk';
import { version as PACKAGE_VERSION } from '../package.json';
import { FlagsContext } from './context';
import type { FlagsProviderProps } from './types';

/** The client agent the API registers this package under (see the api's EnsureClientAgentIsValid). */
const CLIENT_AGENT = 'zenmanage-react';

interface ProviderState {
  isLoading: boolean;
  isReady: boolean;
  error: Error | null;
  revision: number;
}

/**
 * Clients whose rules have loaded at least once. `@zenmanage/sdk` keeps loaded rules when a later
 * load fails, and every manager made from the client shares them, so a new context or new defaults
 * still has rules to answer from. A list of flags alone can't say so: rules may hold no flags.
 */
const clientsWithRules = new WeakSet<Zenmanage>();

function toError(error: unknown): Error {
  return error instanceof Error ? error : new Error(String(error));
}

/**
 * Why the manager's last rules load failed. `all()` and `single()` never throw for a failed load:
 * they serve defaults, so this is the only way to see it. A mock manager in an app's tests may have
 * no `getLoadError()`: then there is nothing to read, and no failure is reported.
 */
function readLoadError(manager: object): Error | null {
  const { getLoadError } = manager as { getLoadError?: () => Error | null };

  return typeof getLoadError === 'function' ? (getLoadError.call(manager) ?? null) : null;
}

function supportsLoadError(manager: object): boolean {
  return typeof (manager as { getLoadError?: unknown }).getLoadError === 'function';
}

function describeContext(context: Context | undefined): string {
  return context === undefined ? '' : JSON.stringify(context);
}

function describeDefaults(defaults: DefaultsCollection | undefined): string {
  if (defaults === undefined) {
    return '';
  }

  return JSON.stringify(
    defaults
      .keys()
      .sort()
      .map((key) => [key, defaults.get(key)])
  );
}

export function FlagsProvider({
  client,
  environmentToken,
  apiEndpoint,
  cacheTtl,
  enableUsageReporting,
  context,
  defaults,
  preload = true,
  onError,
  children,
}: FlagsProviderProps): ReactElement {
  const [state, setState] = useState<ProviderState>(() => ({
    isLoading: preload,
    isReady: !preload,
    error: null,
    revision: 0,
  }));

  // Callers routinely pass `onError` inline, which is a new function every render. Reading it
  // through a ref keeps it out of the dependencies below so it can't restart the preload.
  const onErrorRef = useRef(onError);
  useEffect(() => {
    onErrorRef.current = onError;
  }, [onError]);

  // The SDK returns the same error object until a later attempt replaces it or a load succeeds,
  // so a failure is reported once however many times the provider reads it (a re-prime for a new
  // context, a refresh, React StrictMode running the effect twice).
  const reportedErrorRef = useRef<Error | null>(null);
  const reportError = useCallback((error: Error) => {
    if (reportedErrorRef.current === error) {
      return;
    }

    reportedErrorRef.current = error;
    onErrorRef.current?.(error);
  }, []);

  const resolvedClient = useMemo(() => {
    if (client) {
      return client;
    }

    if (!environmentToken) {
      throw new Error('FlagsProvider requires either a client or an environmentToken.');
    }

    const builder = ConfigBuilder.create()
      .withEnvironmentToken(environmentToken)
      .withClientAgent(CLIENT_AGENT)
      .withSdkVersion(PACKAGE_VERSION);

    if (apiEndpoint) {
      builder.withApiEndpoint(apiEndpoint);
    }

    if (typeof cacheTtl === 'number') {
      builder.withCacheTtl(cacheTtl);
    }

    if (typeof enableUsageReporting === 'boolean') {
      builder.withUsageReporting(enableUsageReporting);
    }

    return new Zenmanage(builder.build());
  }, [client, environmentToken, apiEndpoint, cacheTtl, enableUsageReporting]);

  // `context` and `defaults` are often built inline (`context={Context.single('user', id)}`),
  // so compare them by content: a new-but-equal object must not replace the flag manager,
  // which would put every mounted hook back into its loading state on each parent render.
  const contextSignature = describeContext(context);
  const defaultsSignature = describeDefaults(defaults);
  /* eslint-disable react-hooks/exhaustive-deps */
  const stableContext = useMemo(() => context, [contextSignature]);
  const stableDefaults = useMemo(() => defaults, [defaultsSignature]);
  /* eslint-enable react-hooks/exhaustive-deps */

  const manager = useMemo(() => {
    let result = resolvedClient.flags();

    if (stableContext) {
      result = result.withContext(stableContext);
    }

    if (stableDefaults) {
      result = result.withDefaults(stableDefaults);
    }

    return result;
  }, [resolvedClient, stableContext, stableDefaults]);

  // A background refresh deliberately doesn't set `isLoading`: hooks keep serving their last
  // value while rules re-fetch, so gated UI doesn't unmount and remount on every refresh.
  const refresh = useCallback(async () => {
    try {
      await manager.refreshRules();
      clientsWithRules.add(resolvedClient);
      reportedErrorRef.current = null;
      setState((current) => ({
        ...current,
        isReady: true,
        error: null,
        revision: current.revision + 1,
      }));
    } catch (error) {
      // The SDK keeps the error of the failed refresh for `getLoadError()`. A value that isn't an
      // `Error` is wrapped there, so use that object: the failure then isn't reported twice.
      const resolvedError =
        error instanceof Error ? error : (readLoadError(manager) ?? toError(error));
      reportError(resolvedError);
      setState((current) => ({ ...current, error: resolvedError }));
      throw resolvedError;
    }
  }, [resolvedClient, manager, reportError]);

  // A read can load the rules: the first one with `preload` off, and the first one after
  // `cacheTtl` has passed. That load fails the same way the preload does, without throwing, so
  // the hooks ask after each read. A failure is reported once; a load that worked clears it. It
  // sets `error` only: `isReady` stays as it was, because the hooks are already showing
  // defaults, or the old rules the SDK keeps serving, and a failed reload doesn't undo that.
  const checkLoadError = useCallback(() => {
    const loadError = readLoadError(manager);

    if (loadError !== null) {
      reportError(loadError);
      setState((current) =>
        current.error === loadError ? current : { ...current, error: loadError }
      );
      return;
    }

    // With a mock manager that can't say, there is nothing to say the failure is over
    if (!supportsLoadError(manager)) {
      return;
    }

    clientsWithRules.add(resolvedClient);
    reportedErrorRef.current = null;
    // A load that worked after a failed preload makes the provider ready
    setState((current) =>
      current.error === null ? current : { ...current, isReady: true, error: null }
    );
  }, [resolvedClient, manager, reportError]);

  useEffect(() => {
    let isDisposed = false;

    async function prime(): Promise<void> {
      if (!preload) {
        setState((current) =>
          current.isReady && !current.isLoading && current.error === null
            ? current
            : { ...current, isLoading: false, isReady: true, error: null }
        );
        return;
      }

      setState((current) =>
        current.isLoading && !current.isReady && current.error === null
          ? current
          : { ...current, isLoading: true, isReady: false, error: null }
      );

      try {
        const flags = await manager.all();
        // `all()` served defaults if the rules didn't load. The reads still work, but the
        // failure is the provider's error, the same as one thrown here.
        const loadError = readLoadError(manager);

        if (loadError === null) {
          clientsWithRules.add(resolvedClient);
        }

        // With rules from an earlier load the provider is ready all the same. That load may have
        // been made outside a provider: then a copy without defaults lists the rules' flags.
        const isReady =
          clientsWithRules.has(resolvedClient) ||
          (flags.length > 0 &&
            (await manager.withDefaults(new DefaultsCollection()).all()).length > 0);

        if (!isDisposed) {
          if (loadError !== null) {
            reportError(loadError);
            setState((current) => ({
              ...current,
              isLoading: false,
              isReady,
              error: loadError,
            }));
          } else {
            reportedErrorRef.current = null;
            setState((current) => ({ ...current, isLoading: false, isReady: true, error: null }));
          }
        }
      } catch (error) {
        if (!isDisposed) {
          const resolvedError = toError(error);
          reportError(resolvedError);
          setState((current) => ({
            ...current,
            isLoading: false,
            isReady: false,
            error: resolvedError,
          }));
        }
      }
    }

    void prime();

    return () => {
      isDisposed = true;
    };
  }, [resolvedClient, manager, preload, reportError]);

  const value = useMemo(
    () => ({
      client: resolvedClient,
      manager,
      context: stableContext,
      defaults: stableDefaults,
      isReady: state.isReady,
      isLoading: state.isLoading,
      error: state.error,
      revision: state.revision,
      refresh,
      checkLoadError,
    }),
    [resolvedClient, manager, stableContext, stableDefaults, state, refresh, checkLoadError]
  );

  return <FlagsContext.Provider value={value}>{children}</FlagsContext.Provider>;
}
