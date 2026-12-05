import { DefaultsCollection } from '@zenmanage/sdk';
import { FlagGate, FlagsProvider, useFlag, useVariant } from '@zenmanage/react';

// Used by reads that name no default of their own.
const defaults = DefaultsCollection.fromObject({
  'new-homepage': true,
  'checkout-flow': 'one-page',
});

function DefaultsPanel() {
  // No default here, so a missing flag gives the collection's 'one-page'.
  const { variant } = useVariant('checkout-flow');
  // `useFlag` always takes its own default, which wins over the collection.
  const { value: cartLimit } = useFlag('cart-item-limit', 10);

  return (
    <div>
      <p>Checkout flow: {variant}</p>
      <p>Cart item limit: {cartLimit}</p>
      <FlagGate flagKey="new-homepage" disabledFallback={<p>Classic homepage</p>}>
        <p>New homepage</p>
      </FlagGate>
    </div>
  );
}

export function DefaultsExample() {
  return (
    <FlagsProvider
      environmentToken={process.env.ZENMANAGE_ENVIRONMENT_TOKEN || 'cli_placeholder'}
      defaults={defaults}
    >
      <DefaultsPanel />
    </FlagsProvider>
  );
}
