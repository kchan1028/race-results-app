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

Race Number direction, chosen by the project owner on 2026-12-10 (redesign in progress; the screen layouts follow in later changes): Tyvek-white panels on a cool grey ground, heavy black numerals, a club-blue band. Values live in [globals.css](src/app/globals.css).

| Token | Light | Dark | Use |
|---|---|---|---|
| `--color-bg` | `#eef0f2` | `#0d1015` | Page ground |
| `--color-surface` | `#ffffff` | `#161a21` | Panels, inputs, race numbers |
| `--color-text` | `#0b0b0c` | `#f1f3f6` | Body text and numerals |
| `--color-muted` | `#474c55` | `#b3bac6` | Hints (7.6:1 or better) |
| `--color-border` | `#6b7079` | `#7d8695` | Input borders (at least 3:1) |
| `--color-accent`, `--color-accent-strong` | `#0b0b0c`, `#2b2f36` | `#f1f3f6`, `#ffffff` | The main action is ink, like the numbers on a race panel; hover |
| `--color-link` | `#1b47c9` | `#9db7ff` | Links |
| `--color-band` | `#1f4fd8` | `#3d6af0` | Club-blue identity band, text caret, checkboxes |
| `--color-done`, `--color-done-wash` | `#0b5c3b`, `#e3f3ea` | `#8fe0b4`, `#193528` | Done status text and its tint |
| `--color-attention`, `--color-attention-wash` | `#8a3b00`, `#fdf0dc` | `#f6cf83`, `#3b2f1c` | To do and warnings, always with "!". Set deeper than the direction's `#9a3a06` for contrast margin: 6.8:1 on the ground against 6.2:1 |
| `--color-check-wash` | `#e4e7eb` | `#232a33` | Advisory Check status tint |
| `--color-error` | `#a4161a` | `#ffb1ad` | Errors, always with the word "Error:" |
| `--color-focus` | `#1d4ed8` | `#9fc1ff` | 3 px focus outline |
| `--color-rule` | `#d7dbe0` | `#2b313c` | Hairline rules between list rows |

The **Dark mode** toggle applies the night palette; the browser remembers the choice.

## Typography

[Archivo](https://fonts.google.com/specimen/Archivo) (SIL Open Font License), its Latin variable subset committed in [src/app/fonts](src/app/fonts/) and loaded with `next/font/local` (`--font-archivo`), so builds need no network; other characters fall back to the system stack. Race numbers and the figures staff read at a glance use the heavy display tier (`--weight-number`, 900); everything else is quiet 400 and 600 text, so the contrast between the two tiers carries the hierarchy. Sizes: `--text-sm` 0.875rem for hints, `--text-base` 1rem for body and inputs (16 px stops phones zooming in), `--text-lg` 1.25rem for section headings, `--text-xl` (1.75 to 2.5rem, weight 800) for the page title. Lists and tables use tabular numerals throughout.

A bib anywhere in the app is set as a small race number (`.bib`): white panel, 2 px ink outline, club-blue top band, heavy numerals.

Rhythm: a section heading (`h2`, `h3`) has more space above it (`--space-5`) than below (`--space-2`), and a `section` that follows other content starts with `--space-5`. Body text runs up to 65 characters wide.

## Spacing and size

Spacing steps `--space-1` to `--space-5` (0.25 to 2rem). The page side gutter `--page-gutter` is `min(1.5rem, 24px)`, capped in pixels so enlarged text goes to the content, not the margins. Radius 0.375rem (6 px), squarer like a race panel. Touch targets at least `--target-min` (44px); console controls `--target-console` (56px).

## Components

- **App bar:** every page opens with a white bar whose foot carries the 4 px club-blue band, like the top of a race number. Left, the race-number mark and "Race Results" (home); then tabs for Time, Start, Review, Events and Import, where the current tool reads in ink over a 4 px ink rule (`aria-current="page"`); right, Account and the dark mode switch (an ink-filled switch with a drawn moon when on). Signed-in staff see tabs for their assigned roles. A skip link jumps to the page content. On screens narrower than 40rem the bar stays one row in reading order (so keyboard order matches what is seen): the mark, the tabs (scrolling inside their own space with a soft fade at the right edge when they do not fit, and at the left edge too once the strip has scrolled, so a tab cut by either edge reads as continuing), then Account and the switch as drawn icons, a person and a moon, whose words stay as their accessible names. The current tool's tab is centred in the strip on each page and a keyboard-focused tab is kept clear of either fade, by scrolling only the strip, and tab focus outlines sit inside the tabs so the scroller never clips them. The page never scrolls sideways. Tabs and the switch do not animate: staff use them many times a day.
- **Button:** filled accent for the main action, `.secondary` outline for the rest. Disabled while a request runs, with the label saying what is happening ("Sending…"). A press shows at once as a 10% darker fill (`filter: brightness(0.9)`, which works on any button colour) with an inset shadow (`--shadow-pressed`), so every tap, including keypad keys, visibly registers. It changes no size or position, so the hit area never moves. Hover tints apply only on devices with a real pointer, so they never stick to the last key tapped on a phone. End-wave buttons keep a surface background on hover so their text stays readable in both themes. Keyboard entry and status text never animate.
- **Field:** visible label above, hint below linked with `aria-describedby`. Inputs, selects and text areas share one style. The browser's file button is restyled as an outline button inside a 44 px field.
- **Link rows (`.link-rows`):** a ruled list of destinations (the review and timing wave lists, the signed-in tools). Each row is one large link with no underline: the name in ink (wave names at 1.25rem, weight 800), details muted below, and a drawn chevron at the right. On a real pointer a hovered row takes the surface white. On the signed-in page the tools sit under a "Race-day tools" heading, since the page is the staff hub once signed in.
- **Ruled rows (`.ruled-rows`):** a list as ruled rows, such as the Wave review finish order (riders as race-number chips; the word "Bib" stays in the text, visually hidden) and its device evidence.
- **Disclosure:** a section that opens in place (the Wave review correction and ruling forms) has a bold summary with the drawn chevron in place of the browser's triangle, pointing down while closed and up while open.
- **Checklist row:** a ruled list, not cards. Each row has a drawn icon (check or exclamation mark), the fact in plain words and a status word at the end of the row, set on a tinted square-cornered tag (the shared radius, never a pill): "Done", "To do" for a check that blocks freezing, or "Check" in neutral grey for an advisory one that does not (device reports). Used for the Wave review wrap-up checks.
- **Race-number panel (timing console):** the capture form is printed as a race number: a white panel with a 2 px ink outline and a 6 px club-blue top band, a blue band naming the event and wave, the bib being typed in heavy numerals (3.75 to 9rem, weight 900, shrinking with the number of digits so a 10-digit bib fits at 320 px at any text size, never below a readable 1.75rem unless ten digits need it) over an ink rule, then the 56 px keypad. Digit keys rest on the page ground in the number weight; Backspace is a drawn backspace key whose word stays as its name; labels follow the user's text size, and when the keypad is narrow for its text (a container query in em) Record bib takes its own full-width row, so every label fits at 200% text; Record bib is the one ink-filled action; Unknown rider is a heavy 2 px ink outline. The panel is the console's one frame (the race number itself), read as within the "no cards" constraint (the single-panel exception: one race number, never repeated containers); every list stays ruled rows. On a wider screen the wave time in the status strip reads at the large size. Hold to end wave sits below the capture area with a 2 px ink outline, apart from Record bib, and Mark as unresolved sprint is a secondary (outlined) action. From 56rem wide the panel sits on the left and the unknown and recent crossings on the right, with each recent bib as a race-number chip (`.bib`; the word "Bib" stays in the text for screen readers).
- **Console status bar:** the timing console's wave name, event, wave time, waiting-to-sync count and clock offset sit in one strip pinned to the top of the page, on the page background with a hairline rule below, so they stay in view while the timer scrolls. A clock offset over 200 ms, offline and a paused sync show in the attention colour with the exclamation mark and their words. On screens narrower than 40rem the strip uses a smaller wave name, smaller text and tighter lines, so with a clock warning and a paused sync it stays near a quarter of a phone screen. The Retry sync button keeps its 44 px height.
- **Status icon:** one drawn mark for the whole app, [StatusIcon](src/app/status-icon.tsx): a check for done, an exclamation mark for anything that needs attention. It is decorative; the words beside it carry the meaning. Screens size it through a class name.
- **Status line:** one `role="status"` line under a form for progress and errors. A status line that reports an outcome takes a tone (`data-tone="done"` or `"attention"`): a drawn check or exclamation mark on its tint, with the words in the accent or attention colour. The rider import preview summary and the saved confirmation use it.
- **Browser surfaces:** text selection, the text caret and native checkboxes and radios take the accent colour.
