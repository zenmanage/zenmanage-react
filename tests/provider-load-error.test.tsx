import { StrictMode, type ReactElement } from 'react';
import { act, render, renderHook, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { Context } from '@zenmanage/sdk';
import { FlagsProvider } from '../src/FlagsProvider';
import { useFlagsContext } from '../src/context';
import { useFlag } from '../src/hooks';
import { createMockClient, createMockManager, createWrapper } from './test-utils';

// `all()` and `single()` in @zenmanage/sdk never throw for a failed rules load: they serve
// defaults. `FlagManager.getLoadError()` (5.2.0 and later) is how the provider learns it failed.

function Probe(): ReactElement {
  const state = useFlagsContext();

  return (
    <div>
      <span data-testid="ready">{String(state.isReady)}</span>
      <span data-testid="loading">{String(state.isLoading)}</span>
      <span data-testid="error">{state.error?.message ?? 'none'}</span>
    </div>
  );
}

/**
 * A manager whose `getLoadError()` answers from `state.error`, as the SDK's does. Like the SDK's,
 * `withContext()` makes a new manager that shares the same rules, and so the same error.
 */
function managerWithLoadError() {
  const state: { error: Error | null; loads: number } = { error: null, loads: 0 };

  function build() {
    const manager = createMockManager({ checkout: true });
    manager.withContext.mockImplementation(build);
    manager.all.mockImplementation(async () => {
      state.loads += 1;
      return [];
    });
    Object.assign(manager, { getLoadError: vi.fn(() => state.error) });

    return manager;
  }

  const manager = build();

  return { manager, state, client: createMockClient(manager) };
}

describe('FlagsProvider with a failed rules load', () => {
  it('sets error and calls onError once when the load failed, and ends loading', async () => {
    const { client, state } = managerWithLoadError();
    state.error = new Error('API answered 500');
    const onError = vi.fn();

    const { getByTestId } = render(
      <FlagsProvider client={client as never} onError={onError}>
        <Probe />
      </FlagsProvider>
    );

    await waitFor(() => expect(getByTestId('loading').textContent).toBe('false'));
    expect(getByTestId('error').textContent).toBe('API answered 500');
    expect(onError).toHaveBeenCalledTimes(1);
    expect(onError).toHaveBeenCalledWith(state.error);
  });

  it('treats a failed load like a preload that threw: the provider is not ready', async () => {
    const { client, state } = managerWithLoadError();
    state.error = new Error('API answered 500');

    const { getByTestId } = render(
      <FlagsProvider client={client as never}>
        <Probe />
      </FlagsProvider>
    );

    await waitFor(() => expect(getByTestId('loading').textContent).toBe('false'));
    expect(getByTestId('ready').textContent).toBe('false');
  });

  it('still serves each hook its default, with the provider error on the hook', async () => {
    const { client, manager, state } = managerWithLoadError();
    manager.single.mockImplementation(async (_key: string, defaultValue?: unknown) => ({
      getValue: () => defaultValue,
      isEnabled: () => defaultValue === true,
      asString: () => String(defaultValue),
      asNumber: () => Number(defaultValue),
      asJson: () => defaultValue,
    }));
    state.error = new Error('API answered 500');

    const { result } = renderHook(() => useFlag('checkout', 'fallback'), {
      wrapper: createWrapper(client, true),
    });

    await waitFor(() => expect(result.current.isLoading).toBe(false));
    expect(result.current.value).toBe('fallback');
    expect(result.current.error?.message).toBe('API answered 500');
  });

  it('reports nothing when the load worked', async () => {
    const { client } = managerWithLoadError();
    const onError = vi.fn();

    const { getByTestId } = render(
      <FlagsProvider client={client as never} onError={onError}>
        <Probe />
      </FlagsProvider>
    );

    await waitFor(() => expect(getByTestId('ready').textContent).toBe('true'));
    expect(getByTestId('error').textContent).toBe('none');
    expect(onError).not.toHaveBeenCalled();
  });

  it('reports nothing with an SDK that has no getLoadError()', async () => {
    const manager = createMockManager({ checkout: true });
    const onError = vi.fn();

    const { getByTestId } = render(
      <FlagsProvider client={createMockClient(manager) as never} onError={onError}>
        <Probe />
      </FlagsProvider>
    );

    await waitFor(() => expect(getByTestId('ready').textContent).toBe('true'));
    expect(getByTestId('error').textContent).toBe('none');
    expect(onError).not.toHaveBeenCalled();
  });

  it('calls onError once under StrictMode, which runs the preload twice', async () => {
    const { client, state } = managerWithLoadError();
    state.error = new Error('API answered 500');
    const onError = vi.fn();

    const { getByTestId } = render(
      <StrictMode>
        <FlagsProvider client={client as never} onError={onError}>
          <Probe />
        </FlagsProvider>
      </StrictMode>
    );

    await waitFor(() => expect(getByTestId('error').textContent).toBe('API answered 500'));
    expect(onError).toHaveBeenCalledTimes(1);
  });

  it('calls onError once when a new context re-primes and sees the same failure', async () => {
    const { client, state } = managerWithLoadError();
    state.error = new Error('API answered 500');
    const onError = vi.fn();
    const tree = (id: string) => (
      <FlagsProvider
        client={client as never}
        context={Context.single('user', id)}
        onError={onError}
      >
        <Probe />
      </FlagsProvider>
    );

    const { rerender, getByTestId } = render(tree('u1'));
    await waitFor(() => expect(getByTestId('error').textContent).toBe('API answered 500'));
    rerender(tree('u2'));
    await waitFor(() => expect(state.loads).toBe(2));
    await waitFor(() => expect(getByTestId('loading').textContent).toBe('false'));

    expect(onError).toHaveBeenCalledTimes(1);
  });

  it('calls onError again for a later failure, which is a new error object', async () => {
    const { client, state } = managerWithLoadError();
    state.error = new Error('first');
    const onError = vi.fn();
    const tree = (id: string) => (
      <FlagsProvider
        client={client as never}
        context={Context.single('user', id)}
        onError={onError}
      >
        <Probe />
      </FlagsProvider>
    );

    const { rerender, getByTestId } = render(tree('u1'));
    await waitFor(() => expect(getByTestId('error').textContent).toBe('first'));
    state.error = new Error('second');
    rerender(tree('u2'));
    await waitFor(() => expect(getByTestId('error').textContent).toBe('second'));

    expect(onError).toHaveBeenCalledTimes(2);
  });

  it('clears error when the next load works, and reports a failure after that again', async () => {
    const { client, state } = managerWithLoadError();
    const failure = new Error('API answered 500');
    state.error = failure;
    const onError = vi.fn();
    const tree = (id: string) => (
      <FlagsProvider
        client={client as never}
        context={Context.single('user', id)}
        onError={onError}
      >
        <Probe />
      </FlagsProvider>
    );

    const { rerender, getByTestId } = render(tree('u1'));
    await waitFor(() => expect(getByTestId('error').textContent).toBe('API answered 500'));

    state.error = null;
    rerender(tree('u2'));
    await waitFor(() => expect(getByTestId('error').textContent).toBe('none'));
    expect(getByTestId('ready').textContent).toBe('true');

    // The same object failing again is a new failure: the SDK only returns it again if it made
    // another attempt that failed after the success.
    state.error = failure;
    rerender(tree('u3'));
    await waitFor(() => expect(getByTestId('error').textContent).toBe('API answered 500'));
    expect(onError).toHaveBeenCalledTimes(2);
  });

  it('clears error after a refresh that works', async () => {
    const { client, state } = managerWithLoadError();
    state.error = new Error('API answered 500');
    let refreshFn!: () => Promise<void>;

    function RefreshProbe(): ReactElement {
      const context = useFlagsContext();
      refreshFn = context.refresh;
      return <Probe />;
    }

    const { getByTestId } = render(
      <FlagsProvider client={client as never}>
        <RefreshProbe />
      </FlagsProvider>
    );
    await waitFor(() => expect(getByTestId('error').textContent).toBe('API answered 500'));

    state.error = null;
    await act(async () => {
      await refreshFn();
    });

    expect(getByTestId('error').textContent).toBe('none');
    expect(getByTestId('ready').textContent).toBe('true');
  });

  it('calls onError once when a refresh fails with the error the preload already reported', async () => {
    const { client, manager, state } = managerWithLoadError();
    state.error = new Error('API answered 500');
    // The SDK's refreshRules() throws the error it also keeps for getLoadError()
    manager.refreshRules.mockRejectedValue(state.error);
    const onError = vi.fn();
    let refreshFn!: () => Promise<void>;

    function RefreshProbe(): ReactElement {
      refreshFn = useFlagsContext().refresh;
      return <Probe />;
    }

    const { getByTestId } = render(
      <FlagsProvider client={client as never} onError={onError}>
        <RefreshProbe />
      </FlagsProvider>
    );
    await waitFor(() => expect(getByTestId('error').textContent).toBe('API answered 500'));

    await act(async () => {
      await expect(refreshFn()).rejects.toBe(state.error);
    });

    expect(onError).toHaveBeenCalledTimes(1);
    expect(getByTestId('error').textContent).toBe('API answered 500');
  });
});

describe('FlagsProvider with a rules load that a read triggers', () => {
  /** A manager whose `single()` makes the load, like the SDK's: it fails when `state.failNext` is set. */
  function lazyManager() {
    const { manager, state, client } = managerWithLoadError();
    const control = { failNext: false, failure: new Error('API answered 500') };
    manager.single.mockImplementation(async (_key: string, defaultValue?: unknown) => {
      state.error = control.failNext ? control.failure : null;
      return {
        getValue: () => defaultValue,
        isEnabled: () => defaultValue === true,
        asString: () => String(defaultValue),
        asNumber: () => Number(defaultValue),
        asJson: () => defaultValue,
      };
    });

    return { client, control, state };
  }

  function Reader({ flagKey }: { flagKey: string }): ReactElement {
    const flag = useFlag(flagKey, 'fallback');

    return <span data-testid={`value-${flagKey}`}>{flag.isLoading ? 'loading' : flag.value}</span>;
  }

  it('reports a failed load on the first read when preload is off, and keeps isReady', async () => {
    const { client, control } = lazyManager();
    control.failNext = true;
    const onError = vi.fn();

    const { getByTestId } = render(
      <FlagsProvider client={client as never} preload={false} onError={onError}>
        <Probe />
        <Reader flagKey="checkout" />
      </FlagsProvider>
    );

    await waitFor(() => expect(getByTestId('error').textContent).toBe('API answered 500'));
    expect(getByTestId('value-checkout').textContent).toBe('fallback');
    expect(getByTestId('ready').textContent).toBe('true');
    expect(onError).toHaveBeenCalledTimes(1);
  });

  it('reports the failure once when several hooks read it', async () => {
    const { client, control } = lazyManager();
    control.failNext = true;
    const onError = vi.fn();

    const { getByTestId } = render(
      <FlagsProvider client={client as never} preload={false} onError={onError}>
        <Probe />
        <Reader flagKey="a" />
        <Reader flagKey="b" />
        <Reader flagKey="c" />
      </FlagsProvider>
    );

    await waitFor(() => expect(getByTestId('value-c').textContent).toBe('fallback'));
    await waitFor(() => expect(getByTestId('error').textContent).toBe('API answered 500'));
    expect(onError).toHaveBeenCalledTimes(1);
  });

  it('reports a reload that fails after the rules loaded, and clears when a later read works', async () => {
    const { client, control } = lazyManager();
    const onError = vi.fn();
    const tree = (flagKey: string) => (
      <FlagsProvider client={client as never} preload={false} onError={onError}>
        <Probe />
        <Reader flagKey={flagKey} />
      </FlagsProvider>
    );

    const { rerender, getByTestId } = render(tree('a'));
    await waitFor(() => expect(getByTestId('value-a').textContent).toBe('fallback'));
    expect(getByTestId('error').textContent).toBe('none');

    // cacheTtl passed and the reload this read triggers failed; the old rules are still served
    control.failNext = true;
    rerender(tree('b'));
    await waitFor(() => expect(getByTestId('error').textContent).toBe('API answered 500'));
    expect(getByTestId('ready').textContent).toBe('true');
    expect(onError).toHaveBeenCalledTimes(1);

    control.failNext = false;
    rerender(tree('c'));
    await waitFor(() => expect(getByTestId('error').textContent).toBe('none'));
    expect(onError).toHaveBeenCalledTimes(1);
  });

  it('reports a second failure after a read that worked', async () => {
    const { client, control } = lazyManager();
    const onError = vi.fn();
    const tree = (flagKey: string) => (
      <FlagsProvider client={client as never} preload={false} onError={onError}>
        <Probe />
        <Reader flagKey={flagKey} />
      </FlagsProvider>
    );

    control.failNext = true;
    const { rerender, getByTestId } = render(tree('a'));
    await waitFor(() => expect(getByTestId('error').textContent).toBe('API answered 500'));

    control.failNext = false;
    rerender(tree('b'));
    await waitFor(() => expect(getByTestId('error').textContent).toBe('none'));

    control.failNext = true;
    control.failure = new Error('second failure');
    rerender(tree('c'));
    await waitFor(() => expect(getByTestId('error').textContent).toBe('second failure'));
    expect(onError).toHaveBeenCalledTimes(2);
  });

  it('makes the provider ready when a read loads the rules after a failed preload', async () => {
    const { client, control, state } = lazyManager();
    control.failNext = true;
    state.error = control.failure;
    const onError = vi.fn();
    const tree = (flagKey: string) => (
      <FlagsProvider client={client as never} onError={onError}>
        <Probe />
        <Reader flagKey={flagKey} />
      </FlagsProvider>
    );

    const { rerender, getByTestId } = render(tree('a'));
    await waitFor(() => expect(getByTestId('value-a').textContent).toBe('fallback'));
    expect(getByTestId('ready').textContent).toBe('false');
    expect(getByTestId('error').textContent).toBe('API answered 500');

    control.failNext = false;
    rerender(tree('b'));
    await waitFor(() => expect(getByTestId('ready').textContent).toBe('true'));
    expect(getByTestId('error').textContent).toBe('none');
  });

  it('reports nothing for reads with an SDK that has no getLoadError()', async () => {
    const manager = createMockManager({ checkout: true });
    const onError = vi.fn();

    const { getByTestId } = render(
      <FlagsProvider client={createMockClient(manager) as never} preload={false} onError={onError}>
        <Probe />
        <Reader flagKey="checkout" />
      </FlagsProvider>
    );

    await waitFor(() => expect(getByTestId('value-checkout').textContent).not.toBe('loading'));
    expect(getByTestId('error').textContent).toBe('none');
    expect(onError).not.toHaveBeenCalled();
  });
});
