# Rules for AI assistants in this repository

These apply to every change made by an AI assistant (Claude Code or others)
in nochaos, on top of the docs in `docs/`.

## Writing in the product (portal, emails, docs, API messages)

- Never use the middle dot `·` (U+00B7) as a separator, in any text the user
  reads: UI labels, links, footers, list bullets (CSS `content` too), page
  titles, emails, docs, commit messages. Write a full sentence or use a
  comma, a period, a colon or separate elements instead.
  Wrong: `See plans and prices · simulator`. Right: `See plans, prices and the simulator`.
