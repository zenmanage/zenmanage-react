import { createHash } from 'node:crypto';
import { useState, type PropsWithChildren, type ReactElement } from 'react';
import { act, fireEvent, render, renderHook, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Attribute, Context } from '@zenmanage/sdk';
import { FlagsProvider } from '../src/FlagsProvider';
import { useFlagsContext } from '../src/context';
import { FlagGate } from '../src/FlagGate';
import { useFlag, useVariant } from '../src/hooks';
import { withFlag } from '../src/withFlag';

// A rules file whose context and segment rules list digests, read by the real @zenmanage/sdk
// (only the network is stubbed). The matching is the engine's, and is tested there: these tests
// show that what this package hands the engine is what it needs, so a hashed file works through
// the provider, the hooks and the components exactly as a raw one does.

const SALT = '0123456789abcdef0123456789abcdef';
const OTHER_SALT = 'fedcba9876543210fedcba9876543210';

const digest = (identifier: string, salt = SALT): string =>
  createHash('sha256').update(`${salt}:${identifier}`, 'utf8').digest('hex');

const raw = (identifier: string): string => identifier;

interface Entry {
  identifier: string;
  type: string | null;
}

function rule(
  selector: 'context' | 'segment',
  comparer: string,
  entries: Entry[],
  value: Record<string, unknown>
): unknown {
  return {
    version: `rul_${selector}_${comparer}`,
    description: '',
    position: 1,
    criteria: { selector, selector_subtype: null, comparer, values: entries },
    value: { version: 'val_rule', value },
  };
}

function flagPayload(
  key: string,
  type: string,
  fallback: Record<string, unknown>,
  rules: unknown[] = []
): unknown {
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
      value: { version: `val_${key}`, value: fallback },
    },
    rules,
  };
}

/** One flag per selector and comparer, each listing `alice` and serving `match` to a hit. */
function identifierFlags(as: (identifier: string) => string): unknown[] {
  return (['context', 'segment'] as const).flatMap((selector) =>
    ['equal', 'notequal', 'in', 'notin'].map((comparer) =>
      flagPayload(`${selector}-${comparer}`, 'string', { string: 'fallback' }, [
        rule(selector, comparer, [{ identifier: as('alice'), type: 'user' }], { string: 'match' }),
      ])
    )
  );
}

type Marker = { algorithm: string; salt?: unknown } | undefined;

function rulesFile(flags: unknown[], marker: Marker): Record<string, unknown> {
  return {
    version: '2026-02-24',
    ...(marker === undefined ? {} : { identifier_hash: marker }),
    flags,
  };
}

function stubFiles(files: () => Record<string, unknown>): ReturnType<typeof vi.fn> {
  const fetchMock = vi.fn().mockImplementation((url: string) => {
    const body = url.includes('/v1/flag-json')
      ? { data: { cdn: 'https://cdn.example.com', path: '/rules.json' } }
      : files();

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

const stubFile = (flags: unknown[], marker: Marker): ReturnType<typeof vi.fn> =>
  stubFiles(() => rulesFile(flags, marker));

const marker = (salt = SALT): Marker => ({ algorithm: 'sha256', salt });

function providerFor(context: Context | undefined) {
  return ({ children }: PropsWithChildren): ReactElement => (
    <FlagsProvider
      environmentToken="cli_test_client_key"
      enableUsageReporting={false}
      context={context}
    >
      {children}
    </FlagsProvider>
  );
}

const ALICE: Record<string, string> = {
  'context-equal': 'match',
  'context-notequal': 'fallback',
  'context-in': 'match',
  'context-notin': 'fallback',
  'segment-equal': 'match',
  'segment-notequal': 'fallback',
  'segment-in': 'match',
  'segment-notin': 'fallback',
};

const BOB: Record<string, string> = Object.fromEntries(
  Object.entries(ALICE).map(([key, value]) => [key, value === 'match' ? 'fallback' : 'match'])
);

const NOTHING_MATCHES: Record<string, string> = Object.fromEntries(
  Object.keys(ALICE).map((key) => [key, 'fallback'])
);

/** What every identifier flag serves to the provider's context. */
async function readAll(context: Context | undefined): Promise<Record<string, string>> {
  const { result } = renderHook(
    () =>
      Object.fromEntries(
        Object.keys(ALICE).map((key) => [key, useVariant(key, 'fallback')] as const)
      ),
    { wrapper: providerFor(context) }
  );

  await waitFor(() => {
    expect(Object.values(result.current).every((state) => !state.isLoading)).toBe(true);
  });

  return Object.fromEntries(
    Object.entries(result.current).map(([key, state]) => [key, state.variant])
  );
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('a rules file that lists hashed identifiers, through the provider and the hooks', () => {
  it('matches context and segment rules for the provider context, whatever the comparer', async () => {
    stubFile(identifierFlags(digest), marker());

    expect(await readAll(Context.single('user', 'alice'))).toEqual(ALICE);
  });

  it('serves the other outcome to a context that is not listed', async () => {
    stubFile(identifierFlags(digest), marker());

    expect(await readAll(Context.single('user', 'bob'))).toEqual(BOB);
  });

  it('serves the same values as the same rules listing raw identifiers', async () => {
    stubFile(identifierFlags(raw), undefined);
    const fromRaw = await readAll(Context.single('user', 'alice'));

    stubFile(identifierFlags(digest), marker());
    const fromDigests = await readAll(Context.single('user', 'alice'));

    expect(fromDigests).toEqual(fromRaw);
    expect(fromDigests).toEqual(ALICE);
  });

  it('keeps the type filter of a listed entry', async () => {
    stubFile(identifierFlags(digest), marker());

    // `alice` as a team is not the listed `user`, so nothing matches, negated rules included
    // matching the way they do on a raw file
    const served = await readAll(Context.single('team', 'alice'));

    expect(served['context-equal']).toBe('fallback');
    expect(served['context-in']).toBe('fallback');
    expect(served['segment-in']).toBe('fallback');
  });

  it('hashes the identifier as it was given: case and surrounding spaces count', async () => {
    stubFile(identifierFlags(digest), marker());

    for (const identifier of ['Alice', 'ALICE', ' alice', 'alice ']) {
      expect((await readAll(Context.single('user', identifier)))['context-equal']).toBe('fallback');
    }
  });

  it('matches non-ASCII text as given', async () => {
    const identifier = 'jürgen-😀';
    stubFile(
      [
        flagPayload('unicode', 'string', { string: 'fallback' }, [
          rule('context', 'equal', [{ identifier: digest(identifier), type: 'user' }], {
            string: 'match',
          }),
        ]),
      ],
      marker()
    );

    const { result } = renderHook(() => useVariant('unicode', 'fallback'), {
      wrapper: providerFor(Context.single('user', identifier)),
    });

    await waitFor(() => expect(result.current.isLoading).toBe(false));
    expect(result.current.variant).toBe('match');
  });

  it.each([
    ['no context at all', undefined],
    ['a context with no identifier', new Context('user')],
    ['an empty identifier', Context.single('user', '')],
  ])('matches no context or segment rule for %s, negated ones included', async (_name, context) => {
    stubFile(identifierFlags(digest), marker());

    expect(await readAll(context)).toEqual(NOTHING_MATCHES);
  });

  it('leaves attribute rules and the flag target working', async () => {
    stubFile(
      [
        flagPayload('plan', 'string', { string: 'fallback' }, [
          {
            version: 'rul_plan',
            description: '',
            position: 1,
            criteria: {
              selector: 'attribute',
              selector_subtype: 'plan',
              comparer: 'equal',
              values: ['pro'],
            },
            value: { version: 'val_rule', value: { string: 'pro-plan' } },
          },
        ]),
        flagPayload('plain', 'boolean', { boolean: true }),
      ],
      marker()
    );
    const context = Context.single('user', 'alice');
    context.addAttribute(new Attribute('plan', ['pro']));

    const { result } = renderHook(
      () => ({ plan: useVariant('plan', 'fallback'), plain: useFlag('plain', false) }),
      { wrapper: providerFor(context) }
    );

    await waitFor(() => expect(result.current.plan.isLoading).toBe(false));
    expect(result.current.plan.variant).toBe('pro-plan');
    expect(result.current.plain.value).toBe(true);
  });

  it('stops identifier rules only, for an algorithm the engine does not know', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    stubFile([...identifierFlags(digest), flagPayload('plain', 'boolean', { boolean: true })], {
      algorithm: 'sha512',
      salt: SALT,
    });

    const { result } = renderHook(
      () => ({ plain: useFlag('plain', false), rule: useVariant('context-equal', 'fallback') }),
      { wrapper: providerFor(Context.single('user', 'alice')) }
    );

    await waitFor(() => expect(result.current.rule.isLoading).toBe(false));
    expect(result.current.rule.variant).toBe('fallback');
    expect(result.current.plain.value).toBe(true);
    expect(result.current.rule.error).toBeNull();
    warn.mockRestore();
  });

  it.each([
    ['no salt', { algorithm: 'sha256' }],
    ['a numeric salt', { algorithm: 'sha256', salt: 123 }],
    ['an empty salt', { algorithm: 'sha256', salt: '' }],
  ])('stops identifier rules only, for a marker with %s', async (_name, brokenMarker) => {
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    stubFile(identifierFlags(digest), brokenMarker);

    expect(await readAll(Context.single('user', 'alice'))).toEqual(NOTHING_MATCHES);
  });
});

describe('the context the provider hands the engine', () => {
  it('is the raw identifier, not a digest', async () => {
    stubFile(identifierFlags(digest), marker());
    const context = Context.single('user', 'alice@example.com');

    const { result } = renderHook(() => useFlagsContext(), { wrapper: providerFor(context) });

    await waitFor(() => expect(result.current.isLoading).toBe(false));

    expect(result.current.context).toBe(context);
    expect(result.current.context?.getIdentifier()).toBe('alice@example.com');
  });

  it('is not changed by reading flags from a hashed file', async () => {
    stubFile(identifierFlags(digest), marker());
    const context = Context.single('user', 'alice');

    await readAll(context);

    expect(context.getIdentifier()).toBe('alice');
  });

  it('keeps matching, with no new rules request, when an equal context is passed again', async () => {
    const fetchMock = stubFile(identifierFlags(digest), marker());

    function Harness({ tick }: { tick: number }): ReactElement {
      return (
        <FlagsProvider
          environmentToken="cli_test_client_key"
          enableUsageReporting={false}
          context={Context.single('user', 'alice')}
        >
          <Probe tick={tick} />
        </FlagsProvider>
      );
    }
    function Probe({ tick }: { tick: number }): ReactElement {
      const { variant, isLoading } = useVariant('context-equal', 'fallback');

      return (
        <span data-testid="probe">
          {isLoading ? 'loading' : variant}:{tick}
        </span>
      );
    }

    const { rerender } = render(<Harness tick={0} />);
    await waitFor(() => expect(screen.getByTestId('probe').textContent).toBe('match:0'));
    const requests = fetchMock.mock.calls.length;

    rerender(<Harness tick={1} />);
    await waitFor(() => expect(screen.getByTestId('probe').textContent).toBe('match:1'));

    expect(fetchMock).toHaveBeenCalledTimes(requests);
  });

  it('re-evaluates the mounted hooks when the context changes', async () => {
    stubFile(identifierFlags(digest), marker());

    function App(): ReactElement {
      const [user, setUser] = useState('alice');

      return (
        <FlagsProvider
          environmentToken="cli_test_client_key"
          enableUsageReporting={false}
          context={Context.single('user', user)}
        >
          <Value />
          <button onClick={() => setUser('bob')}>switch</button>
        </FlagsProvider>
      );
    }
    function Value(): ReactElement {
      const { variant, isLoading } = useVariant('context-equal', 'fallback');

      return <span data-testid="value">{isLoading ? 'loading' : variant}</span>;
    }

    render(<App />);
    await waitFor(() => expect(screen.getByTestId('value').textContent).toBe('match'));

    fireEvent.click(screen.getByText('switch'));

    await waitFor(() => expect(screen.getByTestId('value').textContent).toBe('fallback'));
  });
});

describe('FlagGate and withFlag on a hashed rules file', () => {
  const gated = [
    flagPayload('beta', 'boolean', { boolean: false }, [
      rule('context', 'in', [{ identifier: digest('alice'), type: 'user' }], { boolean: true }),
    ]),
    flagPayload('beta-segment', 'boolean', { boolean: false }, [
      rule('segment', 'in', [{ identifier: digest('alice'), type: 'user' }], { boolean: true }),
    ]),
  ];

  function Gates({ context }: { context: Context }): ReactElement {
    const Wrapped = withFlag('beta-segment', { disabledFallback: <span>hoc closed</span> })(() => (
      <span>hoc open</span>
    ));

    return (
      <FlagsProvider
        environmentToken="cli_test_client_key"
        enableUsageReporting={false}
        context={context}
      >
        <FlagGate flagKey="beta" disabledFallback={<span>gate closed</span>}>
          <span>gate open</span>
        </FlagGate>
        <Wrapped />
      </FlagsProvider>
    );
  }

  it('opens a gate and a wrapped component for a listed identifier', async () => {
    stubFile(gated, marker());

    render(<Gates context={Context.single('user', 'alice')} />);

    await waitFor(() => {
      expect(screen.getByText('gate open')).toBeTruthy();
      expect(screen.getByText('hoc open')).toBeTruthy();
    });
  });

  it('keeps them closed for an identifier that is not listed', async () => {
    stubFile(gated, marker());

    render(<Gates context={Context.single('user', 'bob')} />);

    await waitFor(() => {
      expect(screen.getByText('gate closed')).toBeTruthy();
      expect(screen.getByText('hoc closed')).toBeTruthy();
    });
    expect(screen.queryByText('gate open')).toBeNull();
    expect(screen.queryByText('hoc open')).toBeNull();
  });
});

describe('refresh() on a hashed rules file', () => {
  it('replaces the marker with the flags, so a new salt matches', async () => {
    let served = rulesFile(
      identifierFlags((id) => digest(id, SALT)),
      marker(SALT)
    );
    stubFiles(() => served);

    const { result } = renderHook(
      () => ({ value: useVariant('context-equal', 'fallback'), provider: useFlagsContext() }),
      { wrapper: providerFor(Context.single('user', 'alice')) }
    );
    await waitFor(() => expect(result.current.value.isLoading).toBe(false));
    expect(result.current.value.variant).toBe('match');

    served = rulesFile(
      identifierFlags((id) => digest(id, OTHER_SALT)),
      marker(OTHER_SALT)
    );
    await act(async () => {
      await result.current.provider.refresh();
    });

    await waitFor(() => expect(result.current.value.variant).toBe('match'));
    expect(result.current.value.error).toBeNull();
  });

  it('goes back to raw identifiers when the new file has no marker', async () => {
    let served = rulesFile(identifierFlags(digest), marker());
    stubFiles(() => served);

    const { result } = renderHook(
      () => ({ value: useVariant('context-equal', 'fallback'), provider: useFlagsContext() }),
      { wrapper: providerFor(Context.single('user', 'alice')) }
    );
    await waitFor(() => expect(result.current.value.isLoading).toBe(false));
    expect(result.current.value.variant).toBe('match');

    served = rulesFile(identifierFlags(raw), undefined);
    await act(async () => {
      await result.current.provider.refresh();
    });

    await waitFor(() => expect(result.current.value.variant).toBe('match'));
  });

  it('does not match a rule that still lists digests of the old salt', async () => {
    let served = rulesFile(
      identifierFlags((id) => digest(id, SALT)),
      marker(SALT)
    );
    stubFiles(() => served);

    const { result } = renderHook(
      () => ({ value: useVariant('context-equal', 'fallback'), provider: useFlagsContext() }),
      { wrapper: providerFor(Context.single('user', 'alice')) }
    );
    await waitFor(() => expect(result.current.value.isLoading).toBe(false));
    expect(result.current.value.variant).toBe('match');

    // digests made with SALT under a marker that names OTHER_SALT can't match
    served = rulesFile(
      identifierFlags((id) => digest(id, SALT)),
      marker(OTHER_SALT)
    );
    await act(async () => {
      await result.current.provider.refresh();
    });

    await waitFor(() => expect(result.current.value.variant).toBe('fallback'));
  });
});
