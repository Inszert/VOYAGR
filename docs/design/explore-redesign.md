# Explore redesign (Job 4)

Refinement, not a rebrand: dark, Playfair headline, copper accent. Every value below is a token in
`src/app/globals.css` (one place). Ratios are WCAG 2.2 relative-luminance contrast, computed from the hex
values; "chip worst" is `#212329`, what a 90% dark chip becomes over the lightest land it can sit on.

## Palette

### Background layers

| Token                        | Value              | Use                          |
| ---------------------------- | ------------------ | ---------------------------- |
| `--color-bg` (`surface`)     | `#05070e`          | Page                         |
| `--color-bg-alt`             | `#080b13`          | Band between sections        |
| `--color-panel` (`raised`)   | `#0c101b`          | Card                         |
| `--color-field`              | `#0a0e18`          | Inside an input              |
| `--color-panel-2` (`sunken`) | `#10151f`          | Region inside a card, a chip |
| `--color-chip-surface` (new) | `rgba(8,11,20,.9)` | Globe price chip body        |

### Text levels (on bg / panel / panel-2)

| Token       | Value     | bg    | panel | panel-2 |
| ----------- | --------- | ----- | ----- | ------- |
| `ink`       | `#ffffff` | 20.13 | 18.99 | 18.28   |
| `ink-muted` | `#98a0b0` | 7.66  | 7.23  | 6.95    |
| `dim`       | `#7a8190` | 5.15  | 4.86  | 4.67    |

`dim` is the floor for body text and is never used on a globe chip (4.02 on chip worst).

### Copper accent

`brand-ink #d9a877` as type: 9.41 / 8.88 / 8.54. Fill `#8a5130 -> #a0633a` with white type: 6.36 and 4.84.
Copper `#a0633a` as a boundary on bg: 4.16 (needs 3).

### Trip kinds (categorical, always beside a shape and a word)

| Token                  | Value     | Shape   | Word             | bg / panel-2 / chip worst |
| ---------------------- | --------- | ------- | ---------------- | ------------------------- |
| `--color-kind-flights` | `#8fc1ff` | square  | Flights          | 10.77 / 9.78 / 8.41       |
| `--color-kind-stays`   | `#c9aaf2` | house   | Hotels           | 10.08 / 9.15 / 7.86       |
| `--color-kind-both`    | `#d9a877` | diamond | Flights + Hotels | 9.41 / 8.54 / 7.34        |

### Price tiers (sequential: lowest to highest price, shape and word on every use)

| Token                    | Value     | Shape         | Word       | bg / panel-2 / chip worst |
| ------------------------ | --------- | ------------- | ---------- | ------------------------- |
| `--color-tier-cheapest`  | `#7fe3b3` | down triangle | Cheapest   | 12.98 / 11.78 / 10.13     |
| `--color-tier-good`      | `#8fc1ff` | circle        | Good value | 10.77 / 9.78 / 8.41       |
| `--color-tier-expensive` | `#f2b684` | up triangle   | Expensive  | 11.31 / 10.27 / 8.82      |

The tiers are neither status colours (`positive`, `caution`, `critical`) nor trip kinds: a price tier is
never a quality or risk claim. The tier is computed by `src/core/best-options.ts`; the globe chips use the
same thresholds through `src/discovery/chip-tier.ts` (integer arithmetic on `Money`).

### Globe (existing colour settings only)

`--color-stage-sea #1b3a5c -> #1a4468`, `--color-stage-land #46583c -> #4d6340`. Decorative, no text on them,
so no ratio applies; text on the globe is carried by the chip's own surface. Camera and rendering logic are
unchanged. No graticule: the style has no latitude geometry by design (a latitude line draws as a straight
chord), so it is not added.

### Focus ring

`--color-focus #e2c0a0`: 11.77 on bg, 11.11 on panel. 2px solid, 2px offset. Was `brand-500` (4.16).

## Type scale

12 / 14 / 16 / 20 px (Tailwind `text-xs..text-xl`), 28 / 40 px (`--text-display-sm`, `--text-display-md`), Inter for interface, Playfair Display for
headings (unchanged display tokens). Prices use `tabular-nums`. Body line height 1.5, headings 1.1 to 1.15.

## Spacing, radii, shadows

8px grid: `--space-1..6` = 8, 16, 24, 32, 48, 64 px (half step 4px only inside a control).
Radii: control 10px, card 14px, shell 20px, pill full (existing). Cards use `--radius-card` everywhere on Explore.
Shadows: `--shadow-raised` (card), `--shadow-card-hover` (new, card on hover), `--shadow-floating`, `--shadow-lifted`.

## Rules

- A tier or kind is never colour alone: shape plus word.
- A cost is tagged quoted, estimated or excluded; an excluded cost is shown.
- Motion honours `prefers-reduced-motion` (global base rule; chip fades are disabled there).
