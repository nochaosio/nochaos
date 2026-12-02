# Catalog

One file per module in `modules/<id>.yaml`: where its portal pages, backend
code, processes, jobs, tables, stores and tests are, what it depends on, how
mature it is and how far its move to a plugin went. `platform` and
`ingestion` are not modules: they are the backbone and the path every signal
takes before a module sees it, kept in the same format.

The catalog answers "where is X" and "what belongs to module Y". How a module
works is in `docs/modules/<id>.md`.

```sh
scripts/catalog.py           # check, then rewrite docs/modules/README.md and the site's Modules pages
scripts/catalog.py --check   # check only (what CI runs)
```

The check fails when an entry names a path that does not exist, when a module
with a manifest (`apps/services/plugins/<id>`) has no entry, or when a
generated page is stale.

`BRIEF.md` is the template and the rules used to write an entry and its page
from the code. Use it for a new module.
