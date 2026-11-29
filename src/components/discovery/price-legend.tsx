import { cn } from '@/lib/cn';
import { CHIP_TIER_LABEL, type ChipTier } from '@/discovery/chip-tier';

/**
 * The key to the pins on the globe: three tiers, each a shape and a word. A plain list outside the
 * canvas, placed by the page in the globe's box, not a control. The shapes are the pins' own.
 */
const TIERS: readonly ChipTier[] = ['cheapest', 'good_value', 'expensive'];

export function PriceLegend({ className }: { className?: string } = {}) {
  return (
    <ul
      aria-label="Price key"
      className={cn(
        'voyagr-legend pointer-events-none absolute bottom-4 left-4 z-[5] flex flex-wrap items-center gap-x-3 gap-y-1',
        className,
      )}
    >
      {TIERS.map((tier) => (
        <li key={tier} data-tier={tier} className="voyagr-legend-item">
          <span aria-hidden="true" className="voyagr-chip-dot voyagr-legend-shape" />
          {CHIP_TIER_LABEL[tier]}
        </li>
      ))}
    </ul>
  );
}
