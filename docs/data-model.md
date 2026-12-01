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

IDs default to generated UUIDs. Foreign keys prevent deleting a referenced parent. The roster migration enables row-level security and removes API-role grants on all six tables. Access policies and imports are Planned. Use only synthetic riders until role access and privacy are verified.

The [roster migration](../supabase/migrations/20261201130000_race_roster.sql) and [database test](../supabase/tests/race_roster.sql) are the source for these constraints.

## Entry rulings

The [ruling migration](../supabase/migrations/20261201150000_entry_rulings.sql) stores corrections and lap exceptions in `entry_rulings`. Each ruling belongs to a roster entry, including riders who did not start. Writes are append-only. The results engine will use the latest version per entry.

| Fields | Meaning |
|---|---|
| `entry_id`, `version`, `previous_version` | Entry UUID and positive version identify a ruling. Each version after the first references its predecessor for that entry. |
| `client_id` | Unique UUID for a write. A retry uses the same ID. |
| `kind` | Laps down, pulled, DNS, DNF, DQ, OTL, free lap, or clear. A clear version restores the default while preserving prior rulings. |
| `laps_down`, `pull_lap`, `pull_order`, `free_lap_reason` | Laps down needs a positive count. A pull needs a completed lap count and positive order. A free lap needs a nonblank reason. |
| `source`, `made_by`, `made_at_ms` | Source is timer, video or judge. The actor UUID and UTC epoch milliseconds record who entered the ruling and when. Actor authorization comes with the access policies. |

The database rejects updates, deletes and truncation. Row-level security is enabled and API-role grants are revoked. The [ruling tests](../supabase/tests/entry_rulings.sql) cover same-lap pulls, corrections, retry IDs and access defaults.

## Crossing device sequence

The [device-sequence migration](../supabase/migrations/20261201185000_crossing_device_sequence.sql) adds `device_seq` to the crossing record. This positive sequence is optional and belongs only on version 1 of manual captures. Each sequence value identifies one original capture per wave and device. Earlier rows and manual placements entered away from the timing device can leave it null.

For end-of-wave evidence, count originals from the specified wave and phone with a sequence at or below the reported limit. Later corrections leave the original capture count intact. The planned sync writer will assign sequence numbers as it records device captures. The [sequence tests](../supabase/tests/crossing_device_sequence.sql) check the count boundary and scope.
