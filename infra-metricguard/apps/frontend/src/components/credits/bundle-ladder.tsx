import { CREDIT_BUNDLES, CREDIT_BASE_PRICE } from '@/lib/pricing';
import { BundleCard } from './bundle-card.client';

export function BundleLadder() {
  return (
    <section aria-labelledby="bundle-ladder-h">
      <div className="flex items-baseline justify-between mb-4">
        <h2 id="bundle-ladder-h" className="text-xl font-semibold">Buy credits</h2>
        <p className="text-xs text-muted-foreground">Credits never expire.</p>
      </div>
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3 items-stretch">
        {CREDIT_BUNDLES.map((b) => {
          const recommended = b.size === 25;
          const demoted = b.size === 1;
          const savings = b.size === 1 ? 0 : b.size * CREDIT_BASE_PRICE - b.price;
          return (
            <BundleCard
              key={b.size}
              size={b.size}
              price={b.price}
              label={b.label}
              perScan={b.perScan}
              discount={b.discount}
              recommended={recommended}
              demoted={demoted}
              savingsUsd={savings}
            />
          );
        })}
      </div>
      <p className="text-xs text-muted-foreground mt-4">1 credit = 1 full scan with all MetricGuard engines.</p>
    </section>
  );
}
