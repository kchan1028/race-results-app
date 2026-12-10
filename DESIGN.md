# Design system: Race Results App

Status: Proposed (2026-11-30). Set the direction with the `awesome-design` and `impeccable` skills before writing UI code, then record tokens, type, layout, and components here. Distinguish the built baseline from Planned direction.

## Overview

The home page and the [staff sign-in](src/app/sign-in/page.tsx) use the minimal token set below, defined once in [globals.css](src/app/globals.css). The project owner chose minimal tokens on 2026-12-04, to be refined when the console is designed. Console components are Planned.

## Approved constraints

Approved by the project owner on 2026-11-30 in the design review of the [club MVP design](docs/designs/club-mvp-shadow-mode.md). They are requirements for the token work above, not tokens themselves. Screen behaviour lives in the [UX spec](docs/ux-spec.md).

- **Light, high-contrast default.** The timing console is used in direct sun, so the default theme is light with WCAG AA contrast or better. A dark theme is an option for night races, not the default.
- **Status is never colour alone.** Every status (sync state, not saved, to fix, verdicts) pairs a word, an icon and a colour.
- **Large targets on timing screens.** Keypad and console controls are at least 56px; other touch targets at least 44px.
- **Tabular numerals** for every time, bib and count.
- **Legibility-first typeface.** No thin weights or decorative faces for body or numbers.
- **No cards** in the console or the diff report. The console is a list and a keypad; the diff report is a verdict line and tables.

## Colors

| Token | Value | Use |
|---|---|---|
| `--color-bg` | `#f7f8f5` | Page background |
| `--color-surface` | `#ffffff` | Inputs |
| `--color-text` | `#172522` | Body text |
| `--color-muted` | `#46544f` | Hints (about 7:1 on the background) |
| `--color-border` | `#6b7773` | Input borders (at least 3:1) |
| `--color-accent`, `--color-accent-strong` | `#0b5d4b`, `#084a3c` | Primary buttons and links; hover |
| `--color-error` | `#a4161a` | Errors, always with the word "Error:" |
| `--color-focus` | `#1d4ed8` | 3 px focus outline |
| `--color-rule` | `#d5dbd8` | Hairline rules between list rows (decorative; the text carries meaning) |
| `--color-done-wash` | `#e3f1ec` | Tint behind a Done status, with accent text (6.7:1) |
| `--color-attention`, `--color-attention-wash` | `#7a4100`, `#fbefd9` | To do status text and its tint (7.1:1) |
| `--color-check-wash` | `#e9ecea` | Tint behind an advisory Check status, with muted text (6.7:1) |

The **Dark mode** toggle at the top of every screen applies the night palette in [globals.css](src/app/globals.css). The browser remembers the choice. Dark mode uses deep green surfaces, mint actions, blue keyboard focus, and separate tints for errors, warnings, and saved states. Native form controls follow the selected theme.

## Typography

System font stack (`--font-body`), weights 400 and 600 only. Sizes: `--text-sm` 0.875rem for hints, `--text-base` 1rem for body and inputs (16 px stops phones zooming in), `--text-lg` 1.25rem for section headings and, with tabular numerals, for codes and numbers (`.numeric`), `--text-xl` (1.75 to 2.5rem) for the page title. Staff screens are tools, so the title stays small enough to keep the work above the fold on a phone. Lists and tables use tabular numerals throughout.

Rhythm: a section heading (`h2`, `h3`) has more space above it (`--space-5`) than below (`--space-2`), and a `section` that follows other content starts with `--space-5`. Body text runs up to 65 characters wide.

## Spacing and size

Spacing steps `--space-1` to `--space-5` (0.25 to 2rem). Radius 0.5rem. Touch targets at least `--target-min` (44px); console controls `--target-console` (56px).

## Components

- **Button:** filled accent for the main action, `.secondary` outline for the rest. Disabled while a request runs, with the label saying what is happening ("Sending…"). A press shows at once as a 10% darker fill (`filter: brightness(0.9)`, which works on any button colour) with an inset shadow (`--shadow-pressed`), so every tap, including keypad keys, visibly registers. It changes no size or position, so the hit area never moves. Hover tints apply only on devices with a real pointer, so they never stick to the last key tapped on a phone. End-wave buttons keep a surface background on hover so their text stays readable in both themes. Keyboard entry and status text never animate.
- **Field:** visible label above, hint below linked with `aria-describedby`. Inputs, selects and text areas share one style. The browser's file button is restyled as an outline button inside a 44 px field.
- **Checklist row:** a ruled list, not cards. Each row has a drawn icon (check or exclamation mark), the fact in plain words and a status word at the end of the row: "Done", "To do" for a check that blocks freezing, or "Check" in neutral grey for an advisory one that does not (device reports). Used for the Wave review wrap-up checks.
- **Console status bar:** the timing console's wave name, event, wave time, waiting-to-sync count and clock offset sit in one strip pinned to the top of the page, on the page background with a hairline rule below, so they stay in view while the timer scrolls. A clock offset over 200 ms, offline and a paused sync show in the attention colour with the exclamation mark and their words. On screens narrower than 40rem the strip uses a smaller wave name, smaller text and tighter lines, so with a clock warning and a paused sync it stays near a quarter of a phone screen. The Retry sync button keeps its 44 px height.
- **Status icon:** one drawn mark for the whole app, [StatusIcon](src/app/status-icon.tsx): a check for done, an exclamation mark for anything that needs attention. It is decorative; the words beside it carry the meaning. Screens size it through a class name.
- **Status line:** one `role="status"` line under a form for progress and errors. A status line that reports an outcome takes a tone (`data-tone="done"` or `"attention"`): a drawn check or exclamation mark on its tint, with the words in the accent or attention colour. The rider import preview summary and the saved confirmation use it.
- **Browser surfaces:** text selection, the text caret and native checkboxes and radios take the accent colour.
