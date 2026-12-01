# Race roster data model

The first migration defines the roster for a private road race or criterium. Each Omnium day is its own event. A bib can repeat across event days. A race wave is one group that starts together and can contain several scoring categories.

| Table | Columns and constraints |
|---|---|
| `organizations` | UUID `id`, nonblank `name`. One organization can own several events. |
| `events` | UUID `id`, `organization_id`, `name`, `event_date` (local calendar date), `venue`, `timezone`, and `discipline` (`road` or `criterium`). The organization is indexed. |
| `races` | UUID `id`, `event_id`, `name`, `scheduled_start_ms` (UTC epoch milliseconds), and a positive `lap_count` or `distance_meters`, or both. |
| `categories` | UUID `id`, `race_id`, and `name` unique within the wave. |
| `riders` | UUID `id` and nonblank `name`. Rider IDs can be reused across events. |
| `entries` | UUID `id`, `event_id`, `race_id`, `category_id`, `rider_id`, positive integer `bib`, and optional `team`. The wave must belong to the event, and the category must belong to the wave. Bibs are unique per event, and riders can enter each wave once. Indexed by wave and category, and by rider. |

IDs default to generated UUIDs. Foreign keys prevent deleting a referenced parent. The roster migration enables row-level security and removes API-role grants on all six tables. Access policies, imports, and the append-only crossing and ruling records are Planned. Use only synthetic riders until role access and privacy are verified.

The [roster migration](../supabase/migrations/20261201130000_race_roster.sql) and [database test](../supabase/tests/race_roster.sql) are the source for these constraints.
