import type { PropsWithChildren, ReactElement } from 'react';
import { render, renderHook, screen, waitFor } from '@testing-library/react';
import { DefaultsCollection } from '@zenmanage/sdk';
import type { FlagValue } from '@zenmanage/sdk';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { FlagsProvider } from '../src/FlagsProvider';
import { FlagGate } from '../src/FlagGate';
import { useFlag, useVariant } from '../src/hooks';
import { withFlag } from '../src/withFlag';

// Runs against the real @zenmanage/sdk, whose precedence these reads depend on.

function stringFlag(key: string, value: string): unknown {
  return {
    version: `fla_${key}`,
    type: 'string',
    key,
    name: key,
    target: {
      version: `tar_${key}`,
      expired_at: null,
      published_at: '2026-02-20T00:00:00+00:00',
      scheduled_at: null,
      value: { version: `val_${key}`, value: { string: value } },
    },
    rules: [],
  };
}

function stubRules(flags: unknown[] = []): void {
  vi.stubGlobal(
    'fetch',
    vi.fn().mockImplementation((url: string) => {
      const body = url.includes('/v1/flag-json')
        ? { data: { cdn: 'https://cdn.example.com', path: '/rules.json' } }
        : { version: '1', flags };

      return Promise.resolve(
        new Response(JSON.stringify(body), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        })
      );
    })
  );
}

function withDefaults(
  entries: Record<string, FlagValue>
): (props: PropsWithChildren) => ReactElement {
  const defaults = DefaultsCollection.fromObject(entries);

  return function Wrapper({ children }: PropsWithChildren): ReactElement {
    return (
      <FlagsProvider
        environmentToken="cli_test_client_key"
        enableUsageReporting={false}
        defaults={defaults}
      >
        {children}
      </FlagsProvider>
    );
  };
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('provider defaults with useVariant', () => {
  it('uses the entry for a missing flag, from the first render on', async () => {
    stubRules();

    const { result } = renderHook(() => useVariant('checkout'), {
      wrapper: withDefaults({ checkout: 'one-page' }),
    });

    expect(result.current.isLoading).toBe(true);
    expect(result.current.variant).toBe('one-page');

    await waitFor(() => expect(result.current.isLoading).toBe(false));
    expect(result.current.variant).toBe('one-page');
    expect(result.current.error).toBeNull();
  });

  it('uses the entry when the API is unreachable', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('ECONNREFUSED')));

    const { result } = renderHook(() => useVariant('checkout'), {
      wrapper: withDefaults({ checkout: 'one-page' }),
    });
    await waitFor(() => expect(result.current.isLoading).toBe(false));

    expect(result.current.variant).toBe('one-page');
    // The entry still answers; the failed load shows as the error
    expect(result.current.error?.message).toContain('ECONNREFUSED');
  });

  it('prefers the default named on the call', async () => {
    stubRules();

    const { result } = renderHook(() => useVariant('checkout', 'control'), {
      wrapper: withDefaults({ checkout: 'one-page' }),
    });
    await waitFor(() => expect(result.current.isLoading).toBe(false));

    expect(result.current.variant).toBe('control');
  });

  it('prefers a flag that exists over the entry', async () => {
    stubRules([stringFlag('checkout', 'multi-page')]);

    const { result } = renderHook(() => useVariant('checkout'), {
      wrapper: withDefaults({ checkout: 'one-page' }),
    });
    await waitFor(() => expect(result.current.isLoading).toBe(false));

    expect(result.current.variant).toBe('multi-page');
  });

  it("falls back to 'control' for a key the collection doesn't hold", async () => {
    stubRules();

    const { result } = renderHook(() => useVariant('checkout'), {
      wrapper: withDefaults({ other: 'one-page' }),
    });
    await waitFor(() => expect(result.current.isLoading).toBe(false));

    expect(result.current.variant).toBe('control');
  });

  it.each<FlagValue>([true, 42, { name: 'one-page' }])(
    'reads an entry that is not a string (%j) as an empty string',
    async (entry) => {
      stubRules();

      const { result } = renderHook(() => useVariant('checkout'), {
        wrapper: withDefaults({ checkout: entry }),
      });
      await waitFor(() => expect(result.current.isLoading).toBe(false));

      expect(result.current.variant).toBe('');
    }
  );

  it.each<{ entry: FlagValue; enabled: boolean; number: number }>([
    { entry: true, enabled: true, number: 0 },
    { entry: 42, enabled: false, number: 42 },
  ])(
    'returns the flag the SDK builds from the entry $entry',
    async ({ entry, enabled, number }) => {
      stubRules();

      const { result } = renderHook(() => useVariant('checkout'), {
        wrapper: withDefaults({ checkout: entry }),
      });
      await waitFor(() => expect(result.current.isLoading).toBe(false));

      expect(result.current.variant).toBe('');
      expect(result.current.flag?.isEnabled()).toBe(enabled);
      expect(result.current.flag?.asNumber()).toBe(number);
    }
  );

  it('follows a change to the collection', async () => {
    stubRules();
    let entry = 'one-page';

    function Wrapper({ children }: PropsWithChildren): ReactElement {
      return (
        <FlagsProvider
          environmentToken="cli_test_client_key"
          enableUsageReporting={false}
          defaults={DefaultsCollection.fromObject({ checkout: entry })}
        >
          {children}
        </FlagsProvider>
      );
    }

    const { result, rerender } = renderHook(() => useVariant('checkout'), { wrapper: Wrapper });
    await waitFor(() => expect(result.current.variant).toBe('one-page'));

    entry = 'two-page';
    rerender();

    await waitFor(() => {
      expect(result.current.isLoading).toBe(false);
      expect(result.current.variant).toBe('two-page');
    });
  });
});

describe('provider defaults with useFlag', () => {
  it('keeps the default named on the call', async () => {
    stubRules();

    const { result } = renderHook(() => useFlag('limit', 10), {
      wrapper: withDefaults({ limit: 20 }),
    });
    await waitFor(() => expect(result.current.isLoading).toBe(false));

    expect(result.current.value).toBe(10);
  });
});

describe.each(['FlagGate', 'withFlag'] as const)('provider defaults with %s', (kind) => {
  function Gate({
    defaultValue,
    invert,
  }: {
    defaultValue?: boolean;
    invert?: boolean;
  }): ReactElement | null {
    if (kind === 'FlagGate') {
      return (
        <FlagGate
          flagKey="chat"
          defaultValue={defaultValue}
          invert={invert}
          disabledFallback="closed"
        >
          open
        </FlagGate>
      );
    }

    const Wrapped = withFlag('chat', { defaultValue, invert, disabledFallback: 'closed' })(() => (
      <>open</>
    ));

    return <Wrapped />;
  }

  it('shows nothing from the entry until the flags have loaded', async () => {
    stubRules();

    render(<Gate />, { wrapper: withDefaults({ chat: true }) });

    expect(screen.queryByText('open')).toBeNull();
    expect(screen.queryByText('closed')).toBeNull();
    expect(await screen.findByText('open')).toBeDefined();
  });

  it.each<{
    name: string;
    entries: Record<string, FlagValue>;
    defaultValue?: boolean;
    invert?: boolean;
    expected: string;
  }>([
    { name: 'opens on a true entry', entries: { chat: true }, expected: 'open' },
    { name: 'stays closed on a false entry', entries: { chat: false }, expected: 'closed' },
    { name: 'stays closed with no entry', entries: {}, expected: 'closed' },
    { name: 'stays closed on a string entry', entries: { chat: 'true' }, expected: 'closed' },
    { name: 'inverts a true entry', entries: { chat: true }, invert: true, expected: 'closed' },
    {
      name: 'prefers a false default named on it',
      entries: { chat: true },
      defaultValue: false,
      expected: 'closed',
    },
    {
      name: 'prefers a true default named on it',
      entries: { chat: false },
      defaultValue: true,
      expected: 'open',
    },
  ])('$name', async ({ entries, defaultValue, invert, expected }) => {
    stubRules();

    render(<Gate defaultValue={defaultValue} invert={invert} />, {
      wrapper: withDefaults(entries),
    });

    expect(await screen.findByText(expected)).toBeDefined();
  });
});
