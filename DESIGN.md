# Design system: Race Results App

Status: Implemented (2026-12-10). The Race Number redesign of the staff app shipped in pull requests #122 to #132, and this file records what that code does. Change the direction with the `awesome-design` and `impeccable` skills before writing new UI code, then update this file. Label anything not built as Planned.

## Overview

**Race Number.** The staff app reads like race-day kit, not an admin dashboard: the bib is the hero. The bib being typed is printed on a race-number panel, and every bib anywhere is a small race number. Tyvek-white panels sit on a cool grey ground, numerals are heavy black, and a club-blue band marks the app bar and every race number. Lists are ruled rows; there is no sidebar and there are no card grids. The project owner chose this direction on 2026-12-10.

Every token is defined once in [globals.css](src/app/globals.css); screen-specific rules live in each screen's CSS module and use those tokens.

## Approved constraints

Approved by the project owner on 2026-11-30 in the design review of the [club MVP design](docs/designs/club-mvp-shadow-mode.md). They are requirements for the token work above, not tokens themselves. Screen behaviour lives in the [UX spec](docs/ux-spec.md).

- **Light, high-contrast default.** The timing console is used in direct sun, so the default theme is light with WCAG AA contrast or better. A dark theme is an option for night races, not the default.
- **Status is never colour alone.** Every status (sync state, not saved, to fix, verdicts) pairs a word, an icon and a colour.
- **Large targets on timing screens.** Keypad and console controls are at least 56px; other touch targets at least 44px.
- **Tabular numerals** for every time, bib and count.
- **Legibility-first typeface.** No thin weights or decorative faces for body or numbers.
- **No cards** in the console or the diff report. The console is a list and a keypad; the diff report is a verdict line and tables. One exception: the timing console's race-number capture panel. It is a single object, the race number itself, never a repeated container; every list beside it stays ruled rows.

## Colors

Ink, white and cool grey carry almost everything; club blue is the one identity colour, kept for the band; green and amber appear only with a status word. Values live in [globals.css](src/app/globals.css).

| Token | Light | Dark | Use |
|---|---|---|---|
| `--color-bg` | `#eef0f2` | `#0d1015` | Page ground |
| `--color-surface` | `#ffffff` | `#161a21` | Panels, inputs, race numbers |
| `--color-text` | `#0b0b0c` | `#f1f3f6` | Body text and numerals |
| `--color-muted` | `#474c55` | `#b3bac6` | Hints (7.6:1 or better) |
| `--color-border` | `#6b7079` | `#7d8695` | Input borders (at least 3:1) |
| `--color-accent`, `--color-accent-strong` | `#0b0b0c`, `#2b2f36` | `#f1f3f6`, `#ffffff` | The main action is ink, like the numbers on a race panel; hover |
| `--color-on-accent` | `#ffffff` | `#0d1015` | Text on an ink-filled button |
| `--color-link` | `#1b47c9` | `#9db7ff` | Links |
| `--color-band` | `#1f4fd8` | `#3d6af0` | Club-blue identity band, text caret, checkboxes and radios |
| `--color-on-band` | `#ffffff` | `#ffffff` | Text printed on the band |
| `--color-selection` | `#cfdcfb` | `#2b3d6b` | Text selection |
| `--color-done`, `--color-done-wash` | `#0b5c3b`, `#e3f3ea` | `#8fe0b4`, `#193528` | Done status text and its tint |
| `--color-attention`, `--color-attention-wash` | `#8a3b00`, `#fdf0dc` | `#f6cf83`, `#3b2f1c` | To do and warnings, always with "!". Set deeper than the direction's `#9a3a06` for contrast margin: 6.8:1 on the ground against 6.2:1 |
| `--color-check-wash` | `#e4e7eb` | `#232a33` | Advisory Check status tint |
| `--color-error` | `#a4161a` | `#ffb1ad` | Errors, always with the word "Error:" |
| `--color-error-wash` | `#fdecec` | `#3f2224` | Tint behind a flagged table row, which also says "Fix" |
| `--color-disabled` | `#e1e4e8` | `#232832` | Fill of a disabled action button (unknown rider actions) |
| `--color-hold-track` | `#cdd2d9` | `#4a5262` | Empty track of the Hold to end wave ring |
| `--color-focus` | `#1d4ed8` | `#9fc1ff` | 3 px focus outline |
| `--color-rule` | `#d7dbe0` | `#2b313c` | Hairline rules between list rows |

The **Dark mode** toggle applies the night palette; the browser remembers the choice.

## Typography

[Archivo](https://fonts.google.com/specimen/Archivo) (SIL Open Font License), its Latin variable subset committed in [src/app/fonts](src/app/fonts/) and loaded with `next/font/local` (`--font-archivo`), so builds need no network; other characters fall back to the system stack. Race numbers and the figures staff read at a glance use the heavy display tier (`--weight-number`, 900); everything else is quiet 400 and 600 text, so the contrast between the two tiers carries the hierarchy. Sizes: `--text-sm` 0.875rem for hints, `--text-base` 1rem for body and inputs (16 px stops phones zooming in), `--text-lg` 1.25rem for section headings, `--text-xl` (1.75 to 2.5rem, weight 800, -0.025em) for the page title; the console's wave name takes the number weight. Lists and tables use tabular numerals throughout. Uppercase with wide tracking (0.06em) appears only where a race number prints it: the band naming the event and wave. Field labels, including Bib number on the panel, stay in plain case. On Wave review the saved gun time's time of day is a large figure (`--text-xl`, weight 900, tabular), with the date and start source at reading size beside it, because that start sets every wave time on the page.

A bib anywhere in the app is set as a small race number (`.bib`): white panel, 2 px ink outline, 5 px club-blue top band, 3 px corners, heavy tabular numerals.

Rhythm: a section heading (`h2`, `h3`) has more space above it (`--space-5`) than below (`--space-2`), and a `section` that follows other content starts with `--space-5`. Body text runs up to 65 characters wide.

## Spacing and size

Spacing steps `--space-1` to `--space-5` (0.25 to 2rem). The page side gutter `--page-gutter` is `min(1.5rem, 24px)`, capped in pixels so enlarged text goes to the content, not the margins. Radius `--radius` 0.375rem (6 px), squarer like a race panel; the small `.bib` chip uses 3 px. Touch targets at least `--target-min` (44px); console controls `--target-console` (56px).

Page widths: `main` is 44rem, `.wide` pages (tables) 64rem, and the open timing console and the app bar 72rem. Layout changes at two widths: below 40rem the app bar and console status strip go compact, and from 56rem the console sets the panel and the crossing lists side by side.

Depth is flat. Surfaces are separated by the white-on-grey contrast, ink outlines and hairline rules, never by drop shadows. The one shadow is `--shadow-pressed` (`inset 0 2px 4px rgb(0 0 0 / 0.25)`), shown only while a button is pressed.

## Components

- **App bar:** every page opens with a white bar whose foot carries the 4 px club-blue band, like the top of a race number. Left, the race-number mark and "Race Results" (home); then tabs for Time, Start, Review, Events and Import, where the current tool reads in ink over a 4 px ink rule (`aria-current="page"`); right, Account and the dark mode switch (an ink-filled switch with a drawn moon when on). Signed-in staff see tabs for their assigned roles. A skip link jumps to the page content. On screens narrower than 40rem the bar stays one row in reading order (so keyboard order matches what is seen): the mark, the tabs (scrolling inside their own space with a soft fade at the right edge when they do not fit, and at the left edge too once the strip has scrolled, so a tab cut by either edge reads as continuing), then Account and the switch as drawn icons, a person and a moon, whose words stay as their accessible names. The current tool's tab is centred in the strip on each page and a keyboard-focused tab is kept clear of either fade, by scrolling only the strip, and tab focus outlines sit inside the tabs so the scroller never clips them. The page never scrolls sideways. Tabs and the switch do not animate: staff use them many times a day.
- **Button:** filled accent for the main action, `.secondary` outline for the rest. Disabled while a request runs, with the label saying what is happening ("Sending…"). A press shows at once as a 10% darker fill (`filter: brightness(0.9)`, which works on any button colour) with an inset shadow (`--shadow-pressed`), so every tap, including keypad keys, visibly registers. It changes no size or position, so the hit area never moves. Hover tints apply only on devices with a real pointer, so they never stick to the last key tapped on a phone. End-wave buttons keep a surface background on hover so their text stays readable in both themes. Keyboard entry and status text never animate.
- **Field:** visible label above, hint below linked with `aria-describedby`. Inputs, selects and text areas share one style. The browser's file button is restyled as an outline button inside a 44 px field.
- **Link rows (`.link-rows`):** a ruled list of destinations (the review and timing wave lists, the signed-in tools). Each row is one large link with no underline: the name in ink (wave names at 1.25rem, weight 800), details muted below, and a drawn chevron at the right. On a real pointer a hovered row takes the surface white. On the signed-in page the tools sit under a "Race-day tools" heading, since the page is the staff hub once signed in.
- **Ruled rows (`.ruled-rows`):** a list as ruled rows, such as the Wave review finish order (riders as race-number chips; the word "Bib" stays in the text, visually hidden) and its device evidence.
- **Disclosure:** a section that opens in place (the Wave review correction and ruling forms) has a bold summary with the drawn chevron in place of the browser's triangle, pointing down while closed and up while open.
- **Checklist row:** a ruled list, not cards. Each row has a drawn icon (check or exclamation mark), the fact in plain words and a status word at the end of the row, set on a tinted square-cornered tag (the shared radius, never a pill): "Done", "To do" for a check that blocks approval, or "Check" in neutral grey for an advisory one that does not (device reports). Used for the Wave review wrap-up checks under **More checks**.
- **Race-number panel (timing console):** the capture form is printed as a race number: a white panel with a 2 px ink outline and a 6 px club-blue top band, a blue band naming the event and wave, the bib being typed in heavy numerals (3.75 to 9rem, weight 900, shrinking with the number of digits so a 10-digit bib fits at 320 px at any text size, never below a readable 1.75rem unless ten digits need it) over an ink rule, then the 56 px keypad. Digit keys rest on the page ground in the number weight; Backspace is a drawn backspace key whose word stays as its name; labels follow the user's text size, and when the keypad is narrow for its text (a container query in em) Record bib takes its own full-width row, so every label fits at 200% text; Record bib is the one ink-filled action; Unknown rider is a heavy 2 px ink outline. The panel is the console's one frame (the race number itself), the one exception to "no cards" (see [Approved constraints](#approved-constraints)); every list stays ruled rows. On a wider screen the wave time in the status strip reads at the large size. Hold to end wave sits below the capture area with a 2 px ink outline, apart from Record bib, and a small ring beside its label fills in ink over the 1 second hold (no animation with reduced motion); and Mark as unresolved sprint is a secondary (outlined) action. From 56rem wide the panel sits on the left and the unknown and recent crossings on the right, with each recent bib as a race-number chip (`.bib`; the word "Bib" stays in the text for screen readers).
- **Console status bar:** the timing console's wave name, event, wave time, waiting-to-sync count and clock offset sit in one strip pinned to the top of the page, on the page background with a hairline rule below, so they stay in view while the timer scrolls. A clock offset over 200 ms, offline and a paused sync show in the attention colour with the exclamation mark and their words. On screens narrower than 40rem the strip uses a smaller wave name, smaller text and tighter lines, so with a clock warning and a paused sync it stays near a quarter of a phone screen. The Retry sync button keeps its 44 px height.
- **Status icon:** one drawn mark for the whole app, [StatusIcon](src/app/status-icon.tsx): a check for done, an exclamation mark for anything that needs attention. It is decorative; the words beside it carry the meaning. Screens size it through a class name.
- **Status line:** one `role="status"` line under a form for progress and errors. A status line that reports an outcome takes a tone (`data-tone="done"` or `"attention"`): a drawn check or exclamation mark on its tint, with the words in the accent or attention colour. The rider import preview summary and the saved confirmation use it.
- **Table:** a data table (the rider import preview) sits in `.table-scroll`, a white box with a 1 px border and the shared radius that scrolls sideways inside itself so the page never does. Cells are small text with tabular numerals and a rule above each row; a problem row takes the error tint and says "Fix" in its last cell.
- **Browser surfaces:** text selection takes the pale blue `--color-selection`; the text caret and native checkboxes and radios take the band blue.

## Accepted exceptions

- **Thick band on a rounded panel.** The impeccable detector flags `border-accent-on-rounded` on `.bib` in [globals.css](src/app/globals.css) and `.panel` in [capture-form.module.css](src/app/time/capture-form.module.css): a thick club-blue top border on a rounded element. This is deliberate. The club-blue band across the top of a race number is the signature material of the Race Number direction, so keep it on race numbers and do not apply it to other containers.
