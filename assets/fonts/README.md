# Fonts

Both families are by The Barlow Project Authors (https://github.com/jpt/barlow). They're licensed under the SIL Open Font License 1.1; the full text is in [OFL.txt](OFL.txt), which covers both families.

| File | Family and weight | Source package |
| --- | --- | --- |
| `BarlowCondensed-SemiBold.woff2` | Barlow Condensed 600, Latin subset | `@fontsource/barlow-condensed` 5.1.0 |
| `BarlowCondensed-Bold.woff2` | Barlow Condensed 700, Latin subset | `@fontsource/barlow-condensed` 5.1.0 |
| `Barlow-Regular.woff2` | Barlow 400, Latin subset | `@fontsource/barlow` 5.1.0 |
| `Barlow-Medium.woff2` | Barlow 500, Latin subset | `@fontsource/barlow` 5.1.0 |
| `Barlow-SemiBold.woff2` | Barlow 600, Latin subset (also used for 700) | `@fontsource/barlow` 5.1.0 |

How they're used, through the type tokens in `styles.css` (`--display`, `--body`, `--data`), which the Canvas HUD reads too:

- **Barlow Condensed** for display text: titles, headings, labels, HUD labels and the stage banner.
- **Barlow** for body copy, captions, objectives and buttons.
- **Barlow with tabular figures** for gameplay data: counts, prices, gold and timers. Both families include tabular figures (`tnum`).

If the files don't load, local stand-ins sized to match keep layouts in place: "Barlow Condensed Fallback" (Arial Narrow or similar at 78%) and "Barlow Fallback" (Arial, Liberation Sans or Helvetica at 96%).
