import { Container, Icon } from '@/components/ui';
import { HomePicture } from './destination-card';
import { ExcludableItem, ShowHidden } from './excluded-places';
import type { PopularNowCard } from './popular-now-data';
import { RouteWords } from '@/components/search/route-words';

/**
 * "Popular right now": stored, real prices only, cheapest first.
 *
 * Each card says, in words, where the trip starts and ends, what one person pays and what the group
 * pays, how long the trip is, how many stops, what the figure leaves out, and where the photograph
 * comes from. The tier chip is a shape and a word, never a colour alone. With no real stored price
 * the section says prices are on their way instead of showing blank cards or invented figures.
 */

const TIER_SHAPE: Record<string, string> = {
  cheapest: 'polygon(0 0, 100% 0, 50% 100%)',
  good_value: 'circle(50%)',
  expensive: 'polygon(50% 0, 100% 100%, 0 100%)',
};

const TIER_COLOR: Record<string, string> = {
  cheapest: 'var(--color-tier-cheapest)',
  good_value: 'var(--color-tier-good)',
  expensive: 'var(--color-tier-expensive)',
};

export interface PopularNowProps {
  cards: readonly PopularNowCard[];
  originName: string;
  /** "4 to 14 nights", from the assumptions the prices were made for. */
  tripLength: string;
  /** The origin's airport code; with it each card says stored or live in words. */
  originCode?: string;
  /** Where each card's "Compare dates" goes. */
  compareHref: (code: string) => string;
}

function Credit({ card }: { card: PopularNowCard['card'] }) {
  const image = card.image;
  if (!image) return <span>No photograph yet</span>;
  if (image.kind === 'local') return <span>AI-generated illustration, not a photograph</span>;
  const { credit } = image;
  return (
    <span>
      Photo:{' '}
      <a
        href={credit.pageUrl}
        rel="noopener noreferrer nofollow"
        target="_blank"
        className="inline-flex min-h-11 items-center underline underline-offset-4"
      >
        {credit.author ?? 'photographer not stated'}
      </a>
      {credit.licence ? `, ${credit.licence}` : ''}
    </span>
  );
}

export function PopularNow({
  cards,
  originName,
  originCode,
  tripLength,
  compareHref,
}: PopularNowProps) {
  return (
    <section aria-labelledby="popular-now-heading" className="home-scope bg-surface">
      <Container size="wide" className="py-12 lg:py-16">
        <h2 id="popular-now-heading" className="font-display text-ink text-[1.75rem] sm:text-3xl">
          Popular right now
        </h2>
        <p className="text-ink-muted mt-2 max-w-[60ch] text-[15px] leading-relaxed">
          {`The cheapest trips from ${originName} we have a stored price for, cheapest first. Prices are as we last saw them and can change.`}
        </p>

        {cards.length === 0 ? (
          <div className="border-border bg-panel mt-6 rounded-(--radius-card) border p-6">
            <p className="text-ink text-base font-medium">We are fetching today&rsquo;s prices.</p>
            <p className="text-ink-muted mt-1 max-w-[60ch] text-sm leading-relaxed">
              Nothing real is stored for {originName} yet, so we show nothing rather than a guess.
              Search above and the prices will be fetched for your dates.
            </p>
          </div>
        ) : (
          <ul className="mt-6 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {cards.map(
              ({ card, perPerson, group, stops, excludedNote, tier, tierLabel, origin }) => (
                <ExcludableItem
                  key={card.code}
                  code={card.code}
                  name={card.name}
                  className="border-border bg-panel flex flex-col overflow-hidden rounded-(--radius-card) border"
                  buttonClassName="border-border border-t px-2 text-right"
                >
                  <div className="bg-surface-sunken relative aspect-[3/2] overflow-hidden">
                    <HomePicture
                      card={card}
                      sizes="(min-width: 1024px) 380px, (min-width: 640px) 45vw, 92vw"
                    />
                  </div>

                  <div className="flex flex-1 flex-col gap-3 p-4">
                    <div>
                      <h3 className="font-display text-ink text-xl leading-tight">
                        From {origin?.name ?? originName} to {card.name}
                      </h3>
                      <p className="text-ink-muted text-sm">{card.country}</p>
                      {origin || originCode ? (
                        <RouteWords
                          origin={origin?.code ?? originCode!}
                          destination={card.code}
                          names={{
                            [origin?.code ?? originCode!]: origin?.name ?? originName,
                            [card.code]: card.name,
                          }}
                        />
                      ) : null}
                    </div>

                    <p className="text-ink flex flex-wrap items-baseline gap-x-2 tabular-nums">
                      <span className="text-ink-muted text-[13px]">from</span>
                      <span className="text-2xl leading-none font-semibold">{perPerson}</span>
                      <span className="text-ink-muted text-[13px]">per person</span>
                    </p>
                    {group ? (
                      <p className="text-ink-muted -mt-2 text-sm tabular-nums">
                        {group} for the group
                      </p>
                    ) : null}

                    <ul className="text-ink-muted flex flex-wrap items-center gap-x-3 gap-y-1 text-sm">
                      <li>{tripLength}</li>
                      <li>{stops}</li>
                      {tier && tierLabel ? (
                        <li className="text-ink inline-flex items-center gap-1.5 font-medium">
                          <span
                            aria-hidden="true"
                            className="inline-block size-2.5"
                            style={{
                              background: TIER_COLOR[tier] ?? 'currentColor',
                              clipPath: TIER_SHAPE[tier] ?? 'none',
                            }}
                          />
                          {tierLabel}
                        </li>
                      ) : null}
                    </ul>

                    {excludedNote ? (
                      <p className="text-caution-ink text-sm">{excludedNote}</p>
                    ) : null}

                    <div className="mt-auto flex flex-col gap-1 pt-1">
                      <a
                        href={card.aboutHref}
                        className="text-accent-ink inline-flex min-h-11 items-center gap-1.5 text-sm font-medium underline-offset-4 hover:underline"
                      >
                        About {card.name}
                        <Icon name="arrow-right" size={1} className="size-4" />
                      </a>
                      <a
                        href={compareHref(card.code)}
                        className="text-accent-ink inline-flex min-h-11 items-center gap-1.5 text-sm font-medium underline-offset-4 hover:underline"
                      >
                        Compare dates
                        <span className="sr-only"> for {card.name}</span>
                        <Icon name="arrow-right" size={1} className="size-4" />
                      </a>
                      <p className="text-dim text-xs">
                        <Credit card={card} />
                      </p>
                    </div>
                  </div>
                </ExcludableItem>
              ),
            )}
          </ul>
        )}
        <div className="mt-2">
          <ShowHidden />
        </div>
      </Container>
    </section>
  );
}
