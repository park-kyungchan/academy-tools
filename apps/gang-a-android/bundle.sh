#!/usr/bin/env bash
# Builds the unsigned bundle and nothing else: no test runs here, so nothing that Gradle's digests do not cover is fetched.
set -euo pipefail
cd "$(dirname "$0")"

# `unsigned <file>`: fails when the bundle carries a signature. Whoever signs it is the teacher, on his PC.
unsigned() {
  local names
  names=$(unzip -Z1 "$1")
  if grep -E '^META-INF/.*\.(RSA|EC|DSA|SF)$' <<<"$names"; then
    echo "$1 is signed" >&2
    return 1
  fi
}

if [[ ${1:-} == --look ]]; then unsigned "$2"; exit; fi
./gradlew bundleRelease
bundle=(build/outputs/bundle/release/*.aab)
unsigned "${bundle[0]}"
sha256sum "${bundle[0]}"
