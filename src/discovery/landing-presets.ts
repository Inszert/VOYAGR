import { addDays } from '@/core/dates';
import { searchFormDefaults } from '@/search/form-defaults';

/**
 * The three quick starts under the landing search.
 *
 * Each one is a link to the landing page itself with `edit=1` and a complete set of field values,
 * so choosing one fills the form and nothing is searched until the visitor presses Search. It works
 * without JavaScript, can be shared, and the back button undoes it. Pure: the date and the origin
 * are passed in. Travellers, currency and budget stay at the defaults.
 */

export interface LandingPreset {
  readonly id: 'cheapest-week' | 'warm-winter' | 'weekend-city';
  /** The words on the button. */
  readonly label: string;
  /** The query string, `edit=1` included. */
  readonly query: string;
}

const WINDOW_DAYS = 30;
const LEAD_DAYS = 14;

/** The first Friday on or after `LEAD_DAYS` from today, as a calendar date. */
function nextFriday(today: string): string {
  let day = addDays(today, LEAD_DAYS);
  for (let i = 0; i < 7; i += 1) {
    const [y, m, d] = day.split('-').map(Number) as [number, number, number];
    if (new Date(Date.UTC(y, m - 1, d)).getUTCDay() === 5) return day;
    day = addDays(day, 1);
  }
  return day;
}

export function landingPresets(today: string, origin: string, originName: string): LandingPreset[] {
  const base = { ...searchFormDefaults(today), edit: '1', origins: origin };
  const out = (values: Record<string, string>) => new URLSearchParams(values).toString();

  const week = addDays(today, LEAD_DAYS);
  const friday = nextFriday(today);

  return [
    {
      id: 'cheapest-week',
      label: `Cheapest week from ${originName}`,
      query: out({
        ...base,
        destinations: 'anywhere',
        departureDate: week,
        returnDate: addDays(week, 7),
        earliestDeparture: week,
        latestReturn: addDays(week, WINDOW_DAYS),
        minNights: '6',
        maxNights: '8',
        optimisationMode: 'cheapest',
      }),
    },
    {
      id: 'warm-winter',
      label: 'Warm escape in winter',
      query: out({
        ...base,
        destinations: 'anywhere',
        departureDate: week,
        returnDate: addDays(week, 7),
        earliestDeparture: week,
        latestReturn: addDays(week, WINDOW_DAYS),
        minNights: '5',
        maxNights: '10',
        travelStyle: 'chill',
        optimisationMode: 'maximise_beach_time',
      }),
    },
    {
      id: 'weekend-city',
      label: 'Weekend city break',
      query: out({
        ...base,
        destinations: 'anywhere',
        departureDate: friday,
        returnDate: addDays(friday, 3),
        earliestDeparture: friday,
        latestReturn: addDays(friday, WINDOW_DAYS),
        minNights: '2',
        maxNights: '3',
        travelStyle: 'explore',
        optimisationMode: 'best_value',
      }),
    },
  ];
}
