import type { PropsWithChildren, ReactElement } from 'react';
import { act, renderHook, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { FlagsProvider } from '../src/FlagsProvider';
import { useFlagsContext } from '../src/context';
import { useFlag } from '../src/hooks';

// These run against the real @zenmanage/sdk with only the network stubbed. From 5.5.0 the SDK
// reports usage when the value of a flag from `all()` is first read, and the provider preloads
// with `all()`: preloading must not count a flag as used, and a hook's read must count once.

const TOKEN = 'cli_test_client_key';

function flag(key: string, type: string, value: unknown): unknown {
  return {
    version: '1',
    type,
    key,
    name: key,
    target: { value: { value: { [type]: value } } },
    rules: [],
  };
}

function stubApi(): () => string[] {
  const fetchMock = vi.fn(async (input: string): Promise<Response> => {
    if (input.includes('/usage')) {
      return new Response(null, { status: 204 });
    }

    const body = input.startsWith('https://cdn.test')
      ? { version: '1', flags: [flag('promo', 'boolean', true), flag('mode', 'string', 'a')] }
      : { data: { cdn: 'https://cdn.test', path: '/rules.json' } };

    return new Response(JSON.stringify(body), { status: 200 });
  });
  vi.stubGlobal('fetch', fetchMock);

  return () => fetchMock.mock.calls.map(([url]) => url).filter((url) => url.includes('/usage'));
}

function wrapper({ children }: PropsWithChildren): ReactElement {
  return <FlagsProvider environmentToken={TOKEN}>{children}</FlagsProvider>;
}

async function settle(): Promise<void> {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('usage reports', () => {
  it('sends none for the flags the provider preloads or refreshes', async () => {
    const usageReports = stubApi();
    const { result } = renderHook(() => useFlagsContext(), { wrapper });
    await waitFor(() => expect(result.current.isReady).toBe(true));

    await act(() => result.current.refresh());
    await settle();

    expect(usageReports()).toEqual([]);
  });

  it('sends one for the flag a hook reads, and none for the others', async () => {
    const usageReports = stubApi();
    const { result, rerender } = renderHook(() => useFlag('promo', false), { wrapper });
    await waitFor(() => expect(result.current.isLoading).toBe(false));

    rerender();
    await settle();

    expect(result.current.value).toBe(true);
    expect(usageReports()).toHaveLength(1);
    expect(usageReports()[0]).toContain('/promo/');
  });
});
