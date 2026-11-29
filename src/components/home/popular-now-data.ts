import { format, scale, type Money } from '@/core/money';
import type { DataProvenance } from '@/core/trip/provenance';
import { CHIP_TIER_LABEL, type ChipTier } from '@/discovery/chip-tier';
import { DEMO_LABEL, isDemoProvenance } from '@/discovery/demo-fallback';
import type { HomeCard } from './card-data';

/**
 * "Popular right now", reduced to plain values.
 *
 * Only stored, real prices (or, in local mode only, fixtures labelled "Demo data"): a snapshot whose provenance is a fixture, a sandbox, or unknown yields
 * no cards at all, and the section says prices are being fetched rather than showing demo figures as
 * if they were real. Cards are ordered by the group total, cheapest first, and capped. Nothing is
 * priced here: the totals arrive as `Money` from the snapshot, the per-person figure is one
 * division by the number of travellers with an explicit rounding mode, and every string is
 * formatted by `format`.
 */

/** Provenances that name a price a real provider quoted at some point. */
const REAL: readonly DataProvenance[] = ['live', 'cached', 'indicative', 'historical'];

export interface PopularNowInput {
  readonly card: HomeCard;
  readonly total: Money | null;
  readonly stops: number | null;
  readonly excluded: readonly string[];
  readonly tier: ChipTier | null;
}

export interface PopularNowCard {
  readonly card: HomeCard;
  readonly perPerson: string;
  /** The group total, or null when one traveller makes it the same figure. */
  readonly group: string | null;
  readonly stops: string;
  readonly excludedNote: string | null;
  readonly tier: ChipTier | null;
  readonly tierLabel: string | null;
  /** "Demo data" when the figure is a fixture (local mode only); null for stored or live. */
  readonly demoLabel: string | null;
}

export const POPULAR_NOW_LIMIT = 6;

export function stopsLabel(stops: number | null): string {
  if (stops === null) return 'Stops not stated';
  if (stops === 0) return 'Direct';
  return stops === 1 ? '1 stop' : `${stops} stops`;
}

export function toPopularNowCards(
  inputs: readonly PopularNowInput[],
  provenance: DataProvenance,
  passengers: number,
  options: { readonly allowDemo?: boolean } = {},
): PopularNowCard[] {
  const demo = isDemoProvenance(provenance);
  if (!REAL.includes(provenance) && !(demo && options.allowDemo === true)) return [];
  const travellers = Number.isInteger(passengers) && passengers > 0 ? passengers : 1;

  return inputs
    .filter((input): input is PopularNowInput & { total: Money } => input.total !== null)
    .sort((a, b) => a.total.amount - b.total.amount)
    .slice(0, POPULAR_NOW_LIMIT)
    .map((input) => ({
      card: input.card,
      perPerson: format(travellers === 1 ? input.total : scale(input.total, 1 / travellers)),
      group: travellers === 1 ? null : format(input.total),
      stops: stopsLabel(input.stops),
      excludedNote:
        input.excluded.length > 0
          ? `Not included: ${input.excluded.map((c) => c.replace(/_/g, ' ')).join(', ')}`
          : null,
      tier: input.tier,
      tierLabel: input.tier ? CHIP_TIER_LABEL[input.tier] : null,
      demoLabel: demo ? DEMO_LABEL : null,
    }));
}
