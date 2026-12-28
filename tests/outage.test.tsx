import { StrictMode, type PropsWithChildren, type ReactElement } from 'react';
import { act, renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Context, DefaultsCollection, Zenmanage } from '@zenmanage/sdk';
import { FlagsProvider } from '../src/FlagsProvider';
import { useFlagsContext } from '../src/context';
import { useFlag, useVariant } from '../src/hooks';

// After a failed rules load `@zenmanage/sdk` waits before it asks the API again. The provider
// copies the SDK's flag manager for each context and each set of defaults, so these tests run the
// real SDK and count requests: a copy must not start the wait over, or skip it.

/** The SDK tries a load three times before it counts as failed. */
const REQUESTS_PER_FAILED_LOAD = 3;
const WAIT_MS = 30_000;

let fetchMock: ReturnType<typeof vi.fn>;

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  fetchMock = vi.fn(async () => new Response('{}', { status: 500 }));
  vi.stubGlobal('fetch', fetchMock);
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

function stringFlag(key: string, value: string): unknown {
  return {
    version: `fla_${key}`,
    type: 'string',
    key,
    name: key,
    target: { version: `tar_${key}`, value: { version: `val_${key}`, value: { string: value } } },
    rules: [],
  };
}

function serveRules(flags: unknown[]): void {
  fetchMock.mockImplementation(async (url: string) =>
    Response.json(
      url.includes('/v1/flag-json')
        ? { data: { cdn: 'https://cdn.example.com', path: '/rules.json' } }
        : { version: '1', flags }
    )
  );
}

interface Props {
  userId: string;
  banner?: string;
}

function renderInOutage({ strict = false, preload = true } = {}) {
  const props: Props = { userId: 'user-1' };

  function Wrapper({ children }: PropsWithChildren): ReactElement {
    const provider = (
      <FlagsProvider
        environmentToken="cli_test_client_key"
        enableUsageReporting={false}
        preload={preload}
        context={Context.single('user', props.userId)}
        defaults={
          props.banner === undefined
            ? undefined
            : DefaultsCollection.fromObject({ banner: props.banner })
        }
      >
        {children}
      </FlagsProvider>
    );

    return strict ? <StrictMode>{provider}</StrictMode> : provider;
  }

  const hook = renderHook(
    () => ({
      banner: useVariant('banner'),
      checkout: useFlag('checkout', 'fallback'),
      provider: useFlagsContext(),
    }),
    { wrapper: Wrapper }
  );

  const settled = () =>
    waitFor(() => {
      const { banner, checkout, provider } = hook.result.current;
      expect([banner.isLoading, checkout.isLoading]).toEqual([false, false]);
      expect(provider.error).toBeInstanceOf(Error);
    });

  return {
    ...hook,
    settled,
    /** Re-render with other props and wait until every hook has read through the new manager. */
    async change(next: Partial<Props>): Promise<void> {
      const before = hook.result.current.provider.manager;
      Object.assign(props, next);
      hook.rerender();
      expect(hook.result.current.provider.manager).not.toBe(before);
      await settled();
    },
  };
}

describe('FlagsProvider in an outage, against the real @zenmanage/sdk', () => {
  it.each([
    ['with preload', { preload: true }],
    ['with preload off', { preload: false }],
    ['under StrictMode', { strict: true }],
  ])('makes no request for a new context or new defaults during the wait, %s', async (_, how) => {
    const { settled, change, result } = renderInOutage(how);
    await settled();
    expect(fetchMock).toHaveBeenCalledTimes(REQUESTS_PER_FAILED_LOAD);

    await change({ userId: 'user-2' });
    await change({ userId: 'user-3' });
    expect(fetchMock).toHaveBeenCalledTimes(REQUESTS_PER_FAILED_LOAD);

    await change({ banner: 'winter' });
    expect(result.current.banner.variant).toBe('winter');
    await change({ banner: 'spring' });
    expect(result.current.banner.variant).toBe('spring');

    expect(result.current.checkout.value).toBe('fallback');
    expect(fetchMock).toHaveBeenCalledTimes(REQUESTS_PER_FAILED_LOAD);
  });

  it('asks the API again, once, for a new context after the wait', async () => {
    const { settled, change } = renderInOutage();
    await settled();

    vi.setSystemTime(Date.now() + WAIT_MS - 1000);
    await change({ userId: 'user-2' });
    expect(fetchMock).toHaveBeenCalledTimes(REQUESTS_PER_FAILED_LOAD);

    vi.setSystemTime(Date.now() + 2000);
    await change({ userId: 'user-3' });
    expect(fetchMock).toHaveBeenCalledTimes(2 * REQUESTS_PER_FAILED_LOAD);
  });

  it('does not wait when the app calls refresh()', async () => {
    const { settled, result } = renderInOutage();
    await settled();

    await act(async () => {
      await expect(result.current.provider.refresh()).rejects.toBeInstanceOf(Error);
    });

    expect(fetchMock).toHaveBeenCalledTimes(2 * REQUESTS_PER_FAILED_LOAD);
  });

  it('keeps the rules when a refresh() fails, and makes no request for a new context after it', async () => {
    serveRules([stringFlag('checkout', 'one-page')]);
    const { change, result } = renderInOutage();
    await waitFor(() => expect(result.current.checkout.value).toBe('one-page'));

    fetchMock.mockReset();
    fetchMock.mockImplementation(async () => new Response('{}', { status: 500 }));
    await act(async () => {
      await expect(result.current.provider.refresh()).rejects.toBeInstanceOf(Error);
    });
    await change({ userId: 'user-2' });

    expect(result.current.checkout.value).toBe('one-page');
    expect(fetchMock).toHaveBeenCalledTimes(REQUESTS_PER_FAILED_LOAD);
  });

  it.each([
    ['hold flags', [stringFlag('checkout', 'one-page')], 'one-page'],
    ['hold no flags', [], 'fallback'],
  ])(
    'stays ready for a new context or new defaults after a failed refresh(), when the rules %s',
    async (_, flags, value) => {
      serveRules(flags);
      const { change, result } = renderInOutage();
      await waitFor(() => expect(result.current.provider.isReady).toBe(true));

      fetchMock.mockImplementation(async () => new Response('{}', { status: 500 }));
      await act(async () => {
        await expect(result.current.provider.refresh()).rejects.toBeInstanceOf(Error);
      });
      const failure = result.current.provider.error;

      for (const next of [{ userId: 'user-2' }, { banner: 'winter' }]) {
        await change(next);
        expect(result.current.provider.isReady).toBe(true);
        expect(result.current.provider.error).toBe(failure);
        expect(result.current.checkout.value).toBe(value);
      }
    }
  );

  it('stays not ready for a new context or new defaults when no rules ever loaded', async () => {
    const { settled, change, result } = renderInOutage();
    await settled();
    expect(result.current.provider.isReady).toBe(false);

    await change({ userId: 'user-2' });
    expect(result.current.provider.isReady).toBe(false);
    await change({ banner: 'winter' });
    expect(result.current.provider.isReady).toBe(false);
  });

  it.each([
    ['is ready when the client loaded rules before the provider mounted', true],
    ['is not ready, with defaults to serve, when the client never loaded rules', false],
  ])('%s', async (_, loaded) => {
    const client = new Zenmanage({ environmentToken: 'cli_test_client_key' });
    if (loaded) {
      serveRules([stringFlag('checkout', 'one-page')]);
      await client.flags().all();
    }
    fetchMock.mockImplementation(async () => new Response('{}', { status: 500 }));
    await expect(client.flags().refreshRules()).rejects.toBeInstanceOf(Error);

    const { result } = renderHook(() => useFlagsContext(), {
      wrapper: ({ children }: PropsWithChildren) => (
        <FlagsProvider client={client} defaults={DefaultsCollection.fromObject({ banner: 'x' })}>
          {children}
        </FlagsProvider>
      ),
    });
    await waitFor(() => expect(result.current.isLoading).toBe(false));

    expect(result.current.isReady).toBe(loaded);
    expect(result.current.error).toBeInstanceOf(Error);
  });
});
