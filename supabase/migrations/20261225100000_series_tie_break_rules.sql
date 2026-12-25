-- The tie-break rules that the series standings engine applies (src/shared/engine/series-standings.ts).
-- No function, screen or API role has been able to write this table, so no stored rule should fail the check.
-- If someone added another rule by hand, stop here on purpose: a person must choose its replacement,
-- because dropping or rewriting it would silently change how that series breaks ties.
alter table public.series_tie_breaks
  add constraint series_tie_breaks_rule_known check (rule in ('most wins', 'best last result'));
