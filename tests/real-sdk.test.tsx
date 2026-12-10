import type { PropsWithChildren, ReactElement } from 'react';
import { act, render, renderHook, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { FlagsProvider } from '../src/FlagsProvider';
import { useFlagsContext } from '../src/context';
import { FlagGate } from '../src/FlagGate';
import { useFlag, useVariant } from '../src/hooks';
import { withFlag } from '../src/withFlag';

// These tests run the hooks against the real @zenmanage/sdk (only the network is stubbed), so
// they catch drift between this package and the SDK that the mock-based suites can't.

function flagPayload(key: string, type: string, value: Record<string, unknown>): unknown {
  return {
    version: `fla_${key}`,
    type,
    key,
    name: key,
    target: {
      version: `tar_${key}`,
      expired_at: null,
      published_at: '2026-02-20T00:00:00+00:00',
      scheduled_at: null,
      value: { version: `val_${key}`, value },
    },
    rules: [],
  };
}

function stubRules(flags: unknown[]): ReturnType<typeof vi.fn> {
  const fetchMock = vi.fn().mockImplementation((url: string) => {
    const body = url.includes('/v1/flag-json')
      ? { data: { cdn: 'https://cdn.example.com', path: '/rules.json' } }
      : { version: '1', flags };

    return Promise.resolve(
      new Response(JSON.stringify(body), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      })
    );
  });
  vi.stubGlobal('fetch', fetchMock);

  return fetchMock;
}

function wrapper({ children }: PropsWithChildren): ReactElement {
  return (
    <FlagsProvider environmentToken="cli_test_client_key" enableUsageReporting={false}>
      {children}
    </FlagsProvider>
  );
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('hooks against the real @zenmanage/sdk', () => {
  it('evaluates boolean, string, number, and json flags from a rules payload', async () => {
    stubRules([
      flagPayload('promo', 'boolean', { boolean: true }),
      flagPayload('mode', 'string', { string: 'one-page' }),
      flagPayload('timeout', 'number', { number: 1500 }),
      flagPayload('ui', 'json', { json: { theme: 'dark', pageSize: 50 } }),
      flagPayload('steps', 'json', { json: [1, 2, 3] }),
    ]);

    const { result } = renderHook(
      () => ({
        promo: useFlag('promo', false),
        mode: useVariant('mode'),
        timeout: useFlag('timeout', 1000),
        ui: useFlag('ui', { theme: 'light', pageSize: 20 }),
        steps: useFlag<number[]>('steps', []),
      }),
      { wrapper }
    );

    await waitFor(() => {
      const states = Object.values(result.current);
      expect(states.every((state) => !state.isLoading)).toBe(true);
    });

    expect(result.current.promo.value).toBe(true);
    expect(result.current.mode.variant).toBe('one-page');
    expect(result.current.timeout.value).toBe(1500);
    expect(result.current.ui.value).toEqual({ theme: 'dark', pageSize: 50 });
    expect(result.current.steps.value).toEqual([1, 2, 3]);
  });

  it('loads rules once for the whole tree, not once per hook', async () => {
    const fetchMock = stubRules([flagPayload('a', 'boolean', { boolean: true })]);

    const { result } = renderHook(
      () => [useFlag('a', false), useFlag('b', false), useFlag('c', false), useFlag('d', false)],
      { wrapper }
    );
    await waitFor(() => expect(result.current.every((state) => !state.isLoading)).toBe(true));

    // One metadata request plus one CDN request.
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('resolves to the default for a flag that does not exist', async () => {
    stubRules([]);

    const { result } = renderHook(() => useFlag('missing', 'fallback'), { wrapper });
    await waitFor(() => expect(result.current.isLoading).toBe(false));

    expect(result.current.value).toBe('fallback');
    expect(result.current.error).toBeNull();
  });

  it('serves defaults and reports the failed load when the API is unreachable, and reports a failed refresh() again', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('ECONNREFUSED')));
    const onError = vi.fn();

    const { result } = renderHook(
      () => ({ flag: useFlag('promo', true), provider: useFlagsContext() }),
      {
        wrapper: ({ children }: PropsWithChildren) => (
          <FlagsProvider environmentToken="cli_test_client_key" onError={onError}>
            {children}
          </FlagsProvider>
        ),
      }
    );
    await waitFor(() => expect(result.current.flag.isLoading).toBe(false));

    expect(result.current.flag.value).toBe(true);
    expect(result.current.flag.error?.message).toContain('ECONNREFUSED');
    expect(onError).toHaveBeenCalledTimes(1);

    await act(async () => {
      await expect(result.current.provider.refresh()).rejects.toThrow('ECONNREFUSED');
    });

    // The refresh made a new attempt, so its failure is a new error
    expect(result.current.flag.error?.message).toContain('ECONNREFUSED');
    expect(onError).toHaveBeenCalledTimes(2);
  });

  it('picks up changed rules after refresh()', async () => {
    stubRules([flagPayload('promo', 'boolean', { boolean: false })]);

    const { result } = renderHook(() => useFlag('promo', false), { wrapper });
    await waitFor(() => expect(result.current.isLoading).toBe(false));
    expect(result.current.value).toBe(false);

    stubRules([flagPayload('promo', 'boolean', { boolean: true })]);
    await act(async () => {
      await result.current.refresh();
    });

    await waitFor(() => expect(result.current.value).toBe(true));
  });
});

describe('reading a flag as a different type', () => {
  const payload = [
    flagPayload('on', 'boolean', { boolean: true }),
    flagPayload('off', 'boolean', { boolean: false }),
    flagPayload('word', 'string', { string: 'false' }),
    flagPayload('empty', 'string', { string: '' }),
    flagPayload('digits', 'string', { string: '42' }),
    flagPayload('zero', 'number', { number: 0 }),
    flagPayload('count', 'number', { number: 42 }),
    flagPayload('ui', 'json', { json: { theme: 'dark' } }),
  ];

  it.each(['word', 'empty', 'digits', 'zero', 'count', 'ui'])(
    'reads the %s flag as false through a boolean default, even a true one',
    async (key) => {
      stubRules(payload);

      const { result } = renderHook(
        () => ({ offByDefault: useFlag(key, false), onByDefault: useFlag(key, true) }),
        { wrapper }
      );
      await waitFor(() => expect(result.current.onByDefault.isLoading).toBe(false));
      await waitFor(() => expect(result.current.offByDefault.isLoading).toBe(false));

      expect(result.current.offByDefault.value).toBe(false);
      expect(result.current.onByDefault.value).toBe(false);
      expect(result.current.onByDefault.error).toBeNull();
    }
  );

  it('reads a boolean flag as its own value, whatever the default', async () => {
    stubRules(payload);

    const { result } = renderHook(() => ({ on: useFlag('on', false), off: useFlag('off', true) }), {
      wrapper,
    });
    await waitFor(() => {
      expect(result.current.on.isLoading).toBe(false);
      expect(result.current.off.isLoading).toBe(false);
    });

    expect(result.current.on.value).toBe(true);
    expect(result.current.off.value).toBe(false);
  });

  it('returns the boolean default for a flag that does not exist', async () => {
    stubRules(payload);

    const { result } = renderHook(
      () => ({ on: useFlag('missing-on', true), off: useFlag('missing-off', false) }),
      { wrapper }
    );
    await waitFor(() => {
      expect(result.current.on.isLoading).toBe(false);
      expect(result.current.off.isLoading).toBe(false);
    });

    expect(result.current.on.value).toBe(true);
    expect(result.current.off.value).toBe(false);
  });

  it('returns "" or 0, not a converted value or the default, for string and number reads', async () => {
    stubRules(payload);

    const { result } = renderHook(
      () => ({
        variantOfBoolean: useVariant('on'),
        stringOfNumber: useFlag('count', 'fallback'),
        numberOfBoolean: useFlag('on', 7),
        numberOfString: useFlag('digits', 7),
      }),
      { wrapper }
    );
    await waitFor(() => {
      const states = Object.values(result.current);
      expect(states.every((state) => !state.isLoading)).toBe(true);
    });

    expect(result.current.variantOfBoolean.variant).toBe('');
    expect(result.current.stringOfNumber.value).toBe('');
    expect(result.current.numberOfBoolean.value).toBe(0);
    expect(result.current.numberOfString.value).toBe(0);
  });

  it('gives an array default an array, whatever the flag holds', async () => {
    stubRules([...payload, flagPayload('steps', 'json', { json: [1, 2] })]);

    const { result } = renderHook(
      () =>
        ['on', 'word', 'count', 'ui', 'steps', 'missing'].map((key) => useFlag<number[]>(key, [9])),
      { wrapper }
    );
    await waitFor(() => expect(result.current.every((state) => !state.isLoading)).toBe(true));

    expect(result.current.map((state) => state.value)).toEqual([[], [], [], [], [1, 2], [9]]);
    expect(result.current.every((state) => state.error === null)).toBe(true);
  });

  it('reads {} through an object default for a flag without JSON', async () => {
    stubRules(payload);
    const fallback = { theme: 'light' };

    const { result } = renderHook(
      () => ['on', 'word', 'count', 'ui', 'missing'].map((key) => useFlag(key, fallback)),
      { wrapper }
    );
    await waitFor(() => expect(result.current.every((state) => !state.isLoading)).toBe(true));

    expect(result.current.map((state) => state.value)).toEqual([
      {},
      {},
      {},
      { theme: 'dark' },
      fallback,
    ]);
  });

  it('keeps FlagGate and withFlag closed for a flag that is not a boolean', async () => {
    stubRules(payload);
    const Gated = withFlag('zero', {
      defaultValue: true,
      disabledFallback: <span>hoc closed</span>,
    })(() => <span>hoc open</span>);

    render(
      <FlagsProvider environmentToken="cli_test_client_key" enableUsageReporting={false}>
        <FlagGate flagKey="count" defaultValue disabledFallback={<span>gate closed</span>}>
          <span>gate open</span>
        </FlagGate>
        <Gated />
        <FlagGate flagKey="word" invert>
          <span>inverted gate open</span>
        </FlagGate>
      </FlagsProvider>
    );

    await waitFor(() => expect(screen.getByText('inverted gate open')).toBeTruthy());
    await waitFor(() => {
      expect(screen.getByText('gate closed')).toBeTruthy();
      expect(screen.getByText('hoc closed')).toBeTruthy();
    });
    expect(screen.queryByText('gate open')).toBeNull();
    expect(screen.queryByText('hoc open')).toBeNull();
  });
});

describe('a failed rules load against the real @zenmanage/sdk', () => {
  function stubFailingRules(): void {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockImplementation(() =>
        Promise.resolve(
          new Response(JSON.stringify({ message: 'server error' }), {
            status: 500,
            headers: { 'Content-Type': 'application/json' },
          })
        )
      )
    );
  }

  it('sets error and calls onError once, and the hook still serves its default', async () => {
    stubFailingRules();
    const onError = vi.fn();

    const { result } = renderHook(
      () => ({ flag: useFlag('checkout', 'fallback'), provider: useFlagsContext() }),
      {
        wrapper: ({ children }: PropsWithChildren): ReactElement => (
          <FlagsProvider
            environmentToken="cli_test_client_key"
            enableUsageReporting={false}
            onError={onError}
          >
            {children}
          </FlagsProvider>
        ),
      }
    );

    await waitFor(() => expect(result.current.flag.isLoading).toBe(false), { timeout: 20_000 });

    expect(result.current.provider.error).toBeInstanceOf(Error);
    expect(result.current.flag.error).toBe(result.current.provider.error);
    expect(result.current.flag.value).toBe('fallback');
    expect(onError).toHaveBeenCalledTimes(1);
  }, 30_000);
});

describe('a rules load that a read triggers, against the real @zenmanage/sdk', () => {
  function Wrapper(onError: (error: Error) => void, preload: boolean) {
    return ({ children }: PropsWithChildren): ReactElement => (
      <FlagsProvider
        environmentToken="cli_test_client_key"
        enableUsageReporting={false}
        preload={preload}
        onError={onError}
      >
        {children}
      </FlagsProvider>
    );
  }

  afterEach(() => {
    vi.useRealTimers();
  });

  it('reports a failed load with preload off, once, and the hook serves its default', async () => {
    vi.stubGlobal(
      'fetch',
      vi
        .fn()
        .mockImplementation(() =>
          Promise.resolve(
            new Response('{}', { status: 500, headers: { 'Content-Type': 'application/json' } })
          )
        )
    );
    const onError = vi.fn();

    const { result } = renderHook(
      () => ({
        a: useFlag('checkout', 'fallback'),
        b: useFlag('promo', 'other'),
        provider: useFlagsContext(),
      }),
      { wrapper: Wrapper(onError, false) }
    );

    await waitFor(
      () => expect(result.current.a.isLoading || result.current.b.isLoading).toBe(false),
      {
        timeout: 20_000,
      }
    );
    await waitFor(() => expect(result.current.provider.error).toBeInstanceOf(Error));

    expect(result.current.a.value).toBe('fallback');
    expect(result.current.b.value).toBe('other');
    expect(result.current.provider.isReady).toBe(true);
    expect(onError).toHaveBeenCalledTimes(1);
  }, 30_000);

  it('reports a reload after cacheTtl that fails while the old rules are still served', async () => {
    const onError = vi.fn();
    stubRules([flagPayload('checkout', 'string', { string: 'one-page' })]);

    const { result, rerender } = renderHook(
      ({ flagKey }: { flagKey: string }) => ({
        flag: useFlag(flagKey, 'fallback'),
        provider: useFlagsContext(),
      }),
      { wrapper: Wrapper(onError, true), initialProps: { flagKey: 'checkout' } }
    );
    await waitFor(() => expect(result.current.flag.isLoading).toBe(false));
    expect(result.current.flag.value).toBe('one-page');
    expect(result.current.provider.error).toBeNull();

    // cacheTtl passes, and the next read's reload fails
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(Date.now() + 3601 * 1000);
    vi.stubGlobal(
      'fetch',
      vi
        .fn()
        .mockImplementation(() =>
          Promise.resolve(
            new Response('{}', { status: 500, headers: { 'Content-Type': 'application/json' } })
          )
        )
    );
    rerender({ flagKey: 'checkout-2' });

    await waitFor(() => expect(result.current.provider.error).toBeInstanceOf(Error), {
      timeout: 20_000,
    });
    expect(result.current.provider.isReady).toBe(true);
    expect(onError).toHaveBeenCalledTimes(1);

    // The old rules are still served for a flag they hold
    rerender({ flagKey: 'checkout' });
    await waitFor(() => expect(result.current.flag.value).toBe('one-page'));
    expect(onError).toHaveBeenCalledTimes(1);
  }, 40_000);
});
