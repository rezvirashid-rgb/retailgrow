# Design system

The interface should feel like a calm, well-run shop: quiet surfaces, one confident colour, figures you can read at a glance.
Tokens live in `client/src/styles/app.css`. Components live in `client/src/components/`.

## Brand

| Part | Choice | Used for |
|---|---|---|
| **Lagoon** (deep teal, `#005F60`) | Brand colour | Main action, selected item, headline figure, focus ring |
| **Copper** (`#E87822`) | Accent | One spark per view: unread, waiting for you |
| **Ink** (neutral with a trace of teal) | Everything else | Text, borders, surfaces |
| **The mark** | Four tiles: a square, two quarter-turns, a copper dot | Logo, app icon. The same tiles make the pattern (`Weave`) |

Type: **Bricolage Grotesque** for the wordmark and page titles, **Hanken Grotesk** for everything else, **Noto Sans** for Bangla and Nepali. All are open source (OFL) and served by the app itself.

## Rules
1. **Use role tokens, not ramp steps.** `bg-surface`, `text-soft`, `bg-brand`; not `bg-lagoon-700`. Roles are what make dark mode work. Only `brand.tsx` and the headline card use ramp steps.
2. **One main button per view.** Everything else is secondary or quiet.
3. **Status is never colour alone.** Badges carry words; alerts carry an icon.
4. **Amounts are never added across currencies.** Show one currency at a time.
5. **Every screen handles four states:** loading (`Skeleton`), empty (`Empty`), failed (`Failed`, with a retry), and ready.
6. **Pattern is for brand moments** (sign-in, headline card), never behind text or tables.
7. Sentence case, plain words, no exclamation marks. Buttons say what they do.

## Charts
- Series colours have a fixed order, `--series-1` to `--series-8`. Neighbours were tested for colour-blind separation and contrast in both modes. Do not reorder them by eye.
- A colour belongs to a thing (cash is always teal), not to its rank.
- One axis per chart. Two measures need two charts.
- Every chart has a table view (`ChartCard`). Figures and labels use text colours, not series colours.

## Accessibility
Text meets 4.5:1 contrast in both modes. Everything works by keyboard: Ctrl K finds pages and records, arrow keys move in menus, Escape closes. Motion is short and switches off when the device asks for less.
