/**
 * Words for the landing page's trust lines. Pure, so the sentence a visitor reads is tested.
 */

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

const plural = (n: number, unit: string) => `${n} ${unit}${n === 1 ? '' : 's'}`;

/** "Prices checked 12 minutes ago", from a real age. Null means nobody dated them, and it says so. */
export function checkedSentence(ageMs: number | null): string {
  if (ageMs === null) return 'We do not know when prices were last checked';
  if (ageMs < MINUTE) return 'Prices checked just now';
  if (ageMs < HOUR) return `Prices checked ${plural(Math.floor(ageMs / MINUTE), 'minute')} ago`;
  if (ageMs < DAY) return `Prices checked ${plural(Math.floor(ageMs / HOUR), 'hour')} ago`;
  return `Prices checked ${plural(Math.floor(ageMs / DAY), 'day')} ago`;
}

export interface FaqItem {
  readonly question: string;
  readonly answer: string;
}

export const FAQ: readonly FaqItem[] = [
  {
    question: 'What is a whole trip?',
    answer:
      'The flights, the hotel and the ride from the airport, added up into one total. A price for the flight alone hides the rest of the bill, so we show all of it, and say which parts are missing.',
  },
  {
    question: 'How fresh are the prices?',
    answer:
      'Every price carries the time we last saw it, and the page says how long ago that was. Providers change prices all day, so a price you see here can be different when you open the provider.',
  },
  {
    question: 'Do you sell tickets?',
    answer:
      'No. We find and compare. When you choose a trip, we link you to the provider, and you book and pay there.',
  },
  {
    question: 'What does "estimated" mean?',
    answer:
      'Nobody has quoted that number. We worked it out from what we do know, for example a typical hotel rate or the cost of a taxi from the airport. It is a guide, not a price.',
  },
];
