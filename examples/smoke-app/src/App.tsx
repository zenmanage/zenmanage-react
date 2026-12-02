import type { JSX } from 'react';
import { FlagGate, FlagsProvider, useFlag, useVariant, withFlag } from '@zenmanage/react';

interface MockFlag {
  isEnabled: () => boolean;
  asString: () => string;
  asNumber: () => number;
}

interface MockFlagManager {
  withContext: (_context: unknown) => MockFlagManager;
  withDefaults: (_defaults: unknown) => MockFlagManager;
  single: (key: string, defaultValue?: boolean | string | number) => Promise<MockFlag>;
  all: () => Promise<MockFlag[]>;
  refreshRules: () => Promise<void>;
}

interface MockClient {
  flags: () => MockFlagManager;
}

/** Answers like a real flag: each accessor only reads its own type. */
function flagOf(value: boolean | string | number): MockFlag {
  return {
    isEnabled: () => value === true,
    asString: () => (typeof value === 'string' ? value : ''),
    asNumber: () => (typeof value === 'number' ? value : 0),
  };
}

const manager: MockFlagManager = {
  withContext() {
    return this;
  },
  withDefaults() {
    return this;
  },
  async single(key, defaultValue = false) {
    if (key === 'checkout-v2') {
      return flagOf(true);
    }

    if (key === 'checkout-variant') {
      return flagOf('one-page');
    }

    return flagOf(defaultValue);
  },
  async all() {
    return [];
  },
  async refreshRules() {
    return;
  },
};

const client: MockClient = {
  flags: () => manager,
};

function CheckoutView(): JSX.Element {
  const { value: enabled, isLoading } = useFlag('checkout-v2', false);
  const { variant } = useVariant('checkout-variant', 'control');

  if (isLoading) {
    return <div>Loading...</div>;
  }

  return <div>{enabled ? `New checkout (${variant})` : 'Classic checkout'}</div>;
}

function PromoCard(): JSX.Element {
  return <div>Promo Card</div>;
}

const PromoCardIfEnabled = withFlag('checkout-v2')(PromoCard);

export function SmokeApp(): JSX.Element {
  return (
    <FlagsProvider client={client as never} preload={false}>
      <CheckoutView />
      <FlagGate flagKey="checkout-v2" disabledFallback={<div>fallback</div>}>
        <div>FlagGate enabled</div>
      </FlagGate>
      <PromoCardIfEnabled />
    </FlagsProvider>
  );
}
