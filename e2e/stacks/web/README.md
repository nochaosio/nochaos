# stacks/web: the browser SDK test site

Four static pages (`site/`) that load the platform's browser SDK and expose
every behaviour the session cases need: normal, dead and rage clicks, console
errors, failed fetches, uncaught exceptions, `identify`, custom markers, masked
inputs (text, tel, password), real page navigations (the session continues
across pages) and a page with a late LCP element and a layout shift.

Serve `site/` from any static server with a `config.js` that sets the ingest
endpoint and an API key. `site/nochaos.js` is a copy of the browser SDK
bundle (`apps/sdk-browser/dist/nochaos.iife.js`); copy it again after an SDK
change.
