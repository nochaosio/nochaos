# Parts written before search_text existed compute it per read (as slow as
# the old search) and have no n-gram index. Queue the rewrite once: both
# mutations run in the background (~17 s of CPU per million events) and
# survive restarts, so a pending one is never queued twice. A rerun on
# parts that already have them would rewrite every part again.
q() { clickhouse-client -q "$1"; }
parts="database = 'oop' AND table = 'events' AND active AND rows > 0"
[ "$(q "SELECT count() FROM system.mutations WHERE database = 'oop' AND table = 'events' AND NOT is_done AND command LIKE '%search_text%'")" = 0 ] || exit 0
[ "$(q "SELECT count() FROM system.parts WHERE $parts AND name NOT IN (SELECT name FROM system.parts_columns WHERE $parts AND column = 'search_text')")" = 0 ] ||
  q "ALTER TABLE oop.events MATERIALIZE COLUMN search_text"
[ "$(q "SELECT count() FROM system.parts WHERE $parts AND secondary_indices_compressed_bytes = 0")" = 0 ] ||
  q "ALTER TABLE oop.events MATERIALIZE INDEX search_text_ngram"
