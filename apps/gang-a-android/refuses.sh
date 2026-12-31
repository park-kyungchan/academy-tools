#!/usr/bin/env bash
# The build takes an address only as `https://host` or `https://host:port`, and never prints the one it refuses.
set -euo pipefail
cd "$(dirname "$0")"

./gradlew --quiet help -PgangaOrigin=https://page.invalid:8444 >/dev/null
for bad in http://page.invalid:8444 https://page.invalid:8444/ https://page.invalid:8444/x https://Page.invalid https://page.invalid:443 https://me@page.invalid 'https://page.invalid"+x'; do
  if said=$(./gradlew --quiet help "-PgangaOrigin=$bad" 2>&1); then
    echo "taken: $bad" >&2
    exit 1
  fi
  grep -q 'gangaOrigin must be https://host' <<<"$said" || { echo "failed for another reason: $said" >&2; exit 1; }
  if grep -qF "$bad" <<<"$said"; then echo "printed: $bad" >&2; exit 1; fi
done
# In a hosted run also every address that could be a real one.
real=https://page.example.org:8444
if said=$(GITHUB_ACTIONS=true ./gradlew --quiet help "-PgangaOrigin=$real" 2>&1); then echo "taken in a hosted run: $real" >&2; exit 1; fi
grep -q 'gangaOrigin of a hosted run must be an invented one' <<<"$said" || { echo "failed for another reason: $said" >&2; exit 1; }
if grep -qF "$real" <<<"$said"; then echo "printed: $real" >&2; exit 1; fi
echo 'Every malformed address is refused and none is printed.'
