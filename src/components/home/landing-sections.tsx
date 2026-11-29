import Link from 'next/link';
import { Container, Disclosure, Icon, type IconName } from '@/components/ui';
import { format, money } from '@/core/money';
import type { HubCandidate } from '@/core/hub/candidates';
import { SELF_TRANSFER_WARNING_KEY } from '@/core/hub/self-transfer';
import type { HubSaving } from '@/search/hub-saving';
import { checkedSentence, FAQ } from './landing-copy';
import { ExcludableItem, ShowHidden } from './excluded-places';
import { TrackedLink } from './tracked-link';

/**
 * The landing page's content below the first screen: trust, the nearby-airport strip, the watch
 * call to action, how it works, every destination, and the questions. Nothing here computes a
 * figure; the hub saving and the transfer estimates arrive from `src/search/hub-saving.ts` and
 * `src/core/hub`, and every word is plain.
 */

export function TrustSection({ ageMs }: { ageMs: number | null }) {
  return (
    <section aria-labelledby="trust-heading" className="home-scope bg-bg-alt">
      <Container size="wide" className="grid gap-8 py-12 lg:grid-cols-[1.2fr_1fr] lg:py-16">
        <div>
          <h2 id="trust-heading" className="font-display text-ink text-[1.75rem] sm:text-3xl">
            How we label every price
          </h2>
          <p className="text-ink mt-3 text-base font-medium tabular-nums">
            {checkedSentence(ageMs)}
          </p>
          <p className="text-ink-muted mt-2 max-w-[60ch] text-[15px] leading-relaxed">
            Prices come from travel providers and can change before you book. Every cost in a trip
            is tagged <strong className="text-ink">quoted</strong>,{' '}
            <strong className="text-ink">estimated</strong> or{' '}
            <strong className="text-ink">excluded</strong>, and a cost we could not price is shown
            as missing, never as zero.
          </p>
        </div>

        <div
          role="group"
          aria-label="Example of a tagged trip"
          className="border-border bg-panel rounded-(--radius-card) border p-4"
        >
          <p className="text-dim text-xs">Example (no real offer)</p>
          <ul className="divide-border mt-2 divide-y text-sm">
            {(
              [
                ['Flights', 'Quoted', 'A provider named this price.'],
                ['Hotel', 'Estimated', 'Worked out from typical rates.'],
                ['Airport transfer', 'Excluded', 'Not in the total. You arrange it.'],
              ] as const
            ).map(([line, tag, note]) => (
              <li key={line} className="flex items-baseline justify-between gap-3 py-2">
                <span>
                  <span className="text-ink font-medium">{line}</span>
                  <span className="text-ink-muted block">{note}</span>
                </span>
                <span
                  className={
                    tag === 'Quoted'
                      ? 'text-positive-ink font-medium'
                      : tag === 'Estimated'
                        ? 'text-caution-ink font-medium'
                        : 'text-critical-ink font-medium'
                  }
                >
                  {tag}
                </span>
              </li>
            ))}
          </ul>
        </div>
      </Container>
    </section>
  );
}

export interface NearbyStripProps {
  originName: string;
  /** Nearby airports with their static transfer estimate, from `candidatesFor`, origin excluded. */
  nearby: readonly (HubCandidate & { name: string })[];
  /** A material saving found in stored prices, or null. */
  saving: HubSaving | null;
  savingName: string | null;
}

export function NearbyStrip({ originName, nearby, saving, savingName }: NearbyStripProps) {
  if (nearby.length === 0) return null;
  const whole = (minor: number, currency: string) => format(money(minor, currency));

  return (
    <section aria-labelledby="nearby-heading" className="home-scope bg-surface">
      <Container size="wide" className="py-10 lg:py-12">
        <h2 id="nearby-heading" className="font-display text-ink text-[1.5rem] sm:text-2xl">
          Cheaper from a nearby airport?
        </h2>

        {saving ? (
          <p className="text-ink mt-2 max-w-[70ch] text-[15px] leading-relaxed">
            <strong>
              {savingName ?? saving.code} ({saving.code}) is cheaper than {originName}
            </strong>
            : about {whole(saving.savingMinor, saving.currency)} less in total, after an estimated{' '}
            {whole(saving.transferMinor, saving.currency)} for getting there. That figure is an
            estimate.
          </p>
        ) : (
          <p className="text-ink-muted mt-2 text-[15px]">No stored prices to compare yet.</p>
        )}

        <ul className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          {nearby.map((airport) => (
            <li
              key={airport.code}
              className="border-border bg-panel flex flex-col gap-2 rounded-(--radius-card) border p-4"
            >
              <p className="text-ink flex items-baseline justify-between gap-2">
                <span className="text-base font-semibold">{airport.name}</span>
                <span className="text-ink-muted text-sm font-medium tabular-nums">
                  {airport.code}
                </span>
              </p>
              <p className="text-ink-muted text-sm tabular-nums">
                About {airport.distanceKm} km from {originName}
              </p>
              <p className="border-border border-t pt-2 text-sm tabular-nums">
                <span className="text-ink font-medium">{format(airport.transferCost)}</span>
                <span className="text-ink-muted"> · about {airport.transferMinutes} min · </span>
                <span className="text-caution-ink font-medium">estimated</span>
              </p>
            </li>
          ))}
        </ul>

        <p
          className="text-caution-ink mt-4 max-w-[70ch] text-sm leading-relaxed"
          data-warning={SELF_TRANSFER_WARNING_KEY}
        >
          Self-transfer: the flight and the ride are separate bookings. If the ride is late, nobody
          rebooks you.
        </p>
      </Container>
    </section>
  );
}

export function WatchCta({ signedIn }: { signedIn: boolean }) {
  return (
    <section aria-labelledby="watch-heading" className="home-scope bg-bg-alt">
      <Container
        size="wide"
        className="flex flex-col gap-4 py-10 sm:flex-row sm:items-center sm:justify-between lg:py-12"
      >
        <div>
          <h2 id="watch-heading" className="font-display text-ink text-[1.5rem] sm:text-2xl">
            Watch this trip
          </h2>
          <p className="text-ink-muted mt-1 max-w-[56ch] text-[15px] leading-relaxed">
            Save a search and we re-check the price in the background. You get a message when a
            clearly cheaper trip appears. Prices can also go up.
          </p>
        </div>
        <TrackedLink
          event="watch_signup_click"
          href={signedIn ? '/watches' : '/sign-up'}
          className="voyagr-cta ease-standard duration-quick focus-visible:outline-accent-ink inline-flex h-12 shrink-0 items-center justify-center gap-2 rounded-(--radius-pill) px-6 text-[15px] font-medium transition-[filter]"
        >
          <Icon name="bell" size={1} className="size-[18px]" />
          {signedIn ? 'Your watches' : 'Create an account to watch'}
        </TrackedLink>
      </Container>
    </section>
  );
}

const STEPS: readonly { icon: IconName; title: string; body: string }[] = [
  {
    icon: 'search',
    title: 'Tell us where from and when',
    body: 'Pick one or more airports, a few places or anywhere, and your dates or flexible ones.',
  },
  {
    icon: 'tag',
    title: 'See the whole trip priced',
    body: 'Flights, hotel and transfer are added up, each one tagged quoted, estimated or excluded.',
  },
  {
    icon: 'bell',
    title: 'Book with the provider, or watch',
    body: 'We link you to the provider to book. Or save the trip and we tell you if the price drops.',
  },
];

export function HowItWorks() {
  return (
    <section id="how-it-works" aria-labelledby="how-heading" className="home-scope bg-surface">
      <Container size="wide" className="py-12 lg:py-16">
        <h2 id="how-heading" className="font-display text-ink text-[1.75rem] sm:text-3xl">
          How Voyagr works
        </h2>
        <ol className="mt-6 grid gap-6 sm:grid-cols-3">
          {STEPS.map((step, index) => (
            <li key={step.title} className="flex flex-col gap-2">
              <span className="flex items-center gap-3">
                <span
                  aria-hidden="true"
                  className="border-hairline bg-panel text-brand-ink grid size-10 place-items-center rounded-full border"
                >
                  <Icon name={step.icon} size={1} className="size-5" />
                </span>
                <span className="text-ink-muted text-sm tabular-nums">Step {index + 1}</span>
              </span>
              <h3 className="text-ink text-base font-semibold">{step.title}</h3>
              <p className="text-ink-muted max-w-[36ch] text-sm leading-relaxed">{step.body}</p>
            </li>
          ))}
        </ol>
      </Container>
    </section>
  );
}

export interface DestinationGroup {
  readonly label: string;
  readonly places: readonly { code: string; name: string }[];
}

export function AllDestinations({ groups }: { groups: readonly DestinationGroup[] }) {
  if (groups.length === 0) return null;
  return (
    <section aria-labelledby="all-destinations-heading" className="home-scope bg-bg-alt">
      <Container size="wide" className="py-10 lg:py-12">
        <h2 id="all-destinations-heading" className="sr-only">
          All destinations
        </h2>
        <Disclosure summary="All destinations, by region" className="text-sm">
          <div className="flex flex-col gap-6">
            {groups.map((group) => (
              <div key={group.label}>
                <h3 className="text-ink text-sm font-semibold">{group.label}</h3>
                <ul className="mt-1 flex flex-wrap gap-x-3 gap-y-0">
                  {group.places.map((place) => (
                    <ExcludableItem
                      key={place.code}
                      code={place.code}
                      name={place.name}
                      className="inline-flex items-center"
                    >
                      <Link
                        href={`/destinations/${place.code}`}
                        className="text-ink-muted hover:text-ink focus-visible:outline-accent-ink inline-flex min-h-11 items-center rounded-(--radius-control) px-2 underline-offset-4 hover:underline"
                      >
                        {place.name}
                      </Link>
                    </ExcludableItem>
                  ))}
                </ul>
              </div>
            ))}
            <div>
              <ShowHidden />
            </div>
          </div>
        </Disclosure>
      </Container>
    </section>
  );
}

export function Faq() {
  return (
    <section aria-labelledby="faq-heading" className="home-scope bg-surface">
      <Container size="wide" className="py-12 lg:py-16">
        <h2 id="faq-heading" className="font-display text-ink text-[1.75rem] sm:text-3xl">
          Questions
        </h2>
        <div className="mt-6 flex max-w-3xl flex-col gap-2">
          {FAQ.map((item) => (
            <Disclosure
              key={item.question}
              summary={<span className="min-h-8 py-1.5 text-[15px]">{item.question}</span>}
            >
              <p className="text-ink-muted text-[15px] leading-relaxed">{item.answer}</p>
            </Disclosure>
          ))}
        </div>
      </Container>
    </section>
  );
}
