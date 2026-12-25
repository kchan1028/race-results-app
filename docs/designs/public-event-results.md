# Public event search and race results

Status: Public directory, released provisional results, and organizer visibility controls implemented. The event owner chose **Public** as the default for new events. Riders and spectators can search for a public event, choose a race and category, and read results without signing in. Event owners and authorized admins can make the whole event private.

## Visitors can find an event and share a result

| Screen | Route | What the visitor can do |
|---|---|---|
| Event search | `/`, `/events` | Search by event name, city or club. Filter by year and discipline. See each event’s date, venue and results status. |
| Event page | `/e/[eventId]` | Pick a race or start wave. See whether each wave’s results are pending, provisional or official. |
| Race results | `/e/[eventId]/[waveId]?cat=[category]` | Pick a category, find a rider by name, team or bib, and share the category link. Read placing and time or finish status on a phone. Download the wave as a CSV. |
| Series standings | `/series/[seriesId]/standings?cat=[category name]` | Read each category’s points table, find a rider by name or team, and open the series’ events. |
| Event visibility | `/admin/events/visibility?event=[eventId]` | Choose Public or Private, publish the event page, and release or withdraw a frozen result. This screen requires event management permission. |

The results page keeps the event and race names visible so visitors can confirm they have the right result. Category selection updates the share link. Rider search filters the displayed category and keeps the original places. Download results saves the whole released wave. A category search on the page does not change the file. On narrow screens, the rider cell includes the team and bib, so place, rider and time fit without sideways scrolling. When a race has no publishable results, the page gives a clear message in the results area.

## Event visibility applies to the event and all its results

The event setup form starts with Public selected. The event settings page shows the saved choice and uses an explicit save action. A successful save reports the new visibility. When a save fails, the previous setting remains in effect and the owner can retry.

A private event is absent from public search. Public event and result addresses return the same response as an unknown address. Making the event public again restores its links as soon as its race information and results are eligible for public display. Any public feed, download, or cached representation must honor the same visibility check. Staff use the authenticated management tools for private events.

## Race status still governs what appears

An event can be Public while its results are pending. Draft data stays in staff tools. Provisional results carry a visible label and can change after official review. Once an official signs a wave off, its label changes to Official results, except at a [pilot event](../../product.md#launch-criteria). Lists of events say only that results are available, because their waves can differ.

Phase 1 shadow events stay private. Setting the default for new events in Phase 1.5 leaves existing private events private. The [public pilot and rider privacy criteria](../../product.md#launch-criteria) apply before real results appear. Public results follow the [public data rules](../../product.md#quality-requirements).
