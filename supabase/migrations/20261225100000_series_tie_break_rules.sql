-- The tie-break rules that the series standings engine applies (src/shared/engine/series-standings.ts).
alter table public.series_tie_breaks
  add constraint series_tie_breaks_rule_known check (rule in ('most wins', 'best last result'));
