import { expect, type Locator, type Page } from '@playwright/test';
import { waitForEntranceMotion } from './axe';

/**
 * Searches the suite runs, and the controls it presses to build them.
 *
 * The dates are relative to the day the suite runs. A fixed window is only a
 * test until its dates pass; after that the date calendar clamps it, the
 * flexible-dates panel has nothing to sample, and a spec that was green last
 * month is red for a reason that has nothing to do with the product. Counted in
 * UTC, because these are calendar dates and a local-midnight round trip is how
 * they drift by a day.
 */

const DAY = 86_400_000;

function isoDay(offsetDays: number): string {
  return new Date(Date.now() + offsetDays * DAY).toISOString().slice(0, 10);
}

export interface SearchUrl {
  /** A path and query, on the explorer, which is where a search lands. */
  readonly path: string;
  /** The `YYYY-MM` the window opens in: what a watch is named after. */
  readonly month: string;
  readonly earliest: string;
  readonly latest: string;
}

export function aSearch(
  destinations = 'AYT, CHQ, SPU',
  root = '/explore',
  /** Days to slide the whole window, for a second search that is not the first. */
  shiftDays = 0,
): SearchUrl {
  const earliest = isoDay(21 + shiftDays);
  const latest = isoDay(50 + shiftDays);
  const query = new URLSearchParams({
    origins: 'VIE',
    destinations,
    earliestDeparture: earliest,
    latestReturn: latest,
    minNights: '4',
    maxNights: '7',
    passengers: '2',
    currency: 'EUR',
    targetBudget: '650',
    maxBudget: '850',
    travelStyle: 'balanced',
    optimisationMode: 'best_value',
  });

  return {
    path: `${root}?${query.toString()}`,
    month: earliest.slice(0, 7),
    earliest,
    latest,
  };
}

/**
 * Get to the search's fields.
 *
 * The front page's search shows its fields at every width (From, To, dates, travellers, Search);
 * what it folds is "More options", which a test opens itself with
 * `page.locator('summary', { hasText: 'More options' })`. There is no toggle to press, so this
 * waits for the bar's entrance motion to finish (a press that lands while it is still moving goes
 * down on one control and comes up on another) and for the first field to be in place.
 *
 * Kept as the one step every spec takes before it types, so a future fold has one place to be
 * handled.
 */
export async function openSearch(page: Page): Promise<void> {
  await waitForEntranceMotion(page);
  await expect(page.getByRole('combobox', { name: /^From/ })).toBeVisible();
}

/**
 * Wait until React has taken over this element.
 *
 * A form that is a client component (sign-up, "Watch this trip", the trip hub's
 * forms) submitted before hydration is a native POST whose result the page
 * never shows, so the press is lost and the test then waits for a message that
 * is not coming. React marks every DOM node it has hydrated with a
 * `__reactProps$...` property, so the node about to be pressed carries the
 * proof itself - no guess at how long hydration takes, and no help needed from
 * the product.
 */
export async function hydrated(target: Locator): Promise<void> {
  await expect
    .poll(
      () =>
        target.evaluate((element) =>
          Object.keys(element).some((key) => key.startsWith('__reactProps$')),
        ),
      { message: 'waiting for the page to hydrate', timeout: 30_000 },
    )
    .toBe(true);
}

/**
 * Name the places a search from the front page is for.
 *
 * The front page's "To" opens on an "Anywhere" chip, and an anywhere search is a path (a country,
 * then one of its airports, then its trips) that lists priced destinations rather than ranked
 * trips. A test that wants ranked trips from the form names its places first, as a person who
 * knows where they are going does: the Anywhere chip is removed, then each code is typed and
 * chosen with Enter, one chip each.
 */
export async function chooseAPlace(page: Page, places = 'AYT, CHQ, SPU'): Promise<void> {
  await openSearch(page);
  const to = page.getByRole('combobox', { name: /^To/ });
  await hydrated(to);

  const chosen = page.getByRole('list', { name: 'Chosen destinations' });
  for (const remove of await chosen.getByRole('button', { name: /^Remove / }).all()) {
    await remove.click();
  }

  const codes = places.split(/[\s,]+/).filter(Boolean);
  for (const code of codes) {
    await to.fill(code);
    // The first Enter chooses the suggestion; it does not submit the form.
    await to.press('Enter');
    await expect(chosen.getByText(code, { exact: true })).toBeVisible();
  }
}

/**
 * The places chosen in a place field, as the codes on its chips.
 *
 * A place field is a list of chips with a box beside it, so what it holds is read off the chips,
 * not off the box (which holds only what is being typed).
 */
export async function chosenPlaces(page: Page, field: 'From' | 'To'): Promise<string[]> {
  const list = page.getByRole('list', {
    name: field === 'From' ? 'Chosen departure places' : 'Chosen destinations',
  });
  return (await list.getByRole('listitem').allInnerTexts()).map((text) =>
    text.trim().split(/\s+/)[0]!.replace(/,$/, ''),
  );
}

/** Replace the departure places with one, the way a person does: remove the chips, type, Enter. */
export async function chooseAnOrigin(page: Page, code: string): Promise<void> {
  const from = page.getByRole('combobox', { name: /^From/ });
  await hydrated(from);
  const chosen = page.getByRole('list', { name: 'Chosen departure places' });
  for (const remove of await chosen.getByRole('button', { name: /^Remove / }).all()) {
    await remove.click();
  }
  await from.fill(code);
  // The first Enter chooses the suggestion; it does not submit the form.
  await from.press('Enter');
  await expect(chosen.getByText(code, { exact: true })).toBeVisible();
}
