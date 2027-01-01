# The client of the academy's server

`src/lms/` holds every request that the tools send to the academy's learning system, with the checks of its answers and of the pages it was
written for. `modules/academy-workbench/tools/edu-ops` and `edu-ops-pdf` import it; it has no program of its own. The other directories
below `src/` hold only what `src/lms/` imports.

`bun install --frozen-lockfile --ignore-scripts`, then `bun run check`. Every person, record and page in the tests is invented, and no
test sends a request. `docs/daily-record-authoring-policy.md` is the policy for a lesson record.

The web page that once stood here, and its store, were removed in January 2027. Their code is in the history of this repository.
