#!/usr/bin/env python3
"""Fail when a file other than code is added or changed below a private directory.

A private directory has `private` as a word of its name: `private`, `private-*`, `*_private`, `a-private-b`.

The files tracked when this check arrived are grandfathered by the sha256 of
their path (scripts/private-data-grandfathered.sha256), so no name is written
here. Grandfathered files may stay or be deleted, not changed. Never add a line
for new data.
"""

import hashlib
import re
import subprocess
import sys
from pathlib import Path

ALLOW_LIST = "scripts/private-data-grandfathered.sha256"
# The only files a private directory may hold: code. Everything else counts as data, whatever its ending.
CODE = re.compile(r"\.(ts|tsx|js|mjs|cjs|py|sh|rs)$", re.IGNORECASE)
PRIVATE = re.compile(r"(.*[-_. ])?private([-_. ].*)?$", re.IGNORECASE | re.DOTALL)


def is_private_data(path: str) -> bool:
    *directories, name = path.split("/")
    return any(PRIVATE.match(d) for d in directories) and CODE.search(name) is None


def git(root: Path, *args: str, check: bool = True) -> subprocess.CompletedProcess:
    return subprocess.run(["git", "-C", str(root), *args], capture_output=True, check=check)


def names(root: Path, *args: str) -> set[str]:
    out = git(root, *args).stdout.decode("utf-8", "surrogateescape")
    return {p for p in out.split("\0") if p}


def has(root: Path, rev: str) -> bool:
    return git(root, "rev-parse", "--verify", "--quiet", rev + "^{commit}", check=False).returncode == 0


def changed(root: Path) -> set[str]:
    """Paths added or changed by the commits under test and by the uncommitted tree."""
    diff = ("--no-renames", "--name-only", "-z", "--diff-filter=AMT")
    found = names(root, "diff", *diff, "HEAD", "--") | names(root, "diff", "--cached", *diff, "HEAD", "--")
    on_main = has(root, "origin/main") and git(
        root, "merge-base", "--is-ancestor", "HEAD", "origin/main", check=False
    ).returncode == 0
    if has(root, "origin/main") and not on_main:
        # The log sees what a commit added and a later one removed; `--diff-merges=c` and the diff from
        # the merge base see what a merge resolution changed, which a plain log does not show.
        found |= names(root, "log", "--format=", "--diff-merges=c", *diff, "origin/main..HEAD", "--")
        found |= names(root, "diff", *diff, "origin/main...HEAD", "--")
    elif has(root, "HEAD^"):
        found |= names(root, "diff", *diff, "HEAD^", "HEAD", "--")
    return found


def violations(root: Path) -> list[str]:
    listed = root / ALLOW_LIST
    allowed = set(listed.read_text().split()) if listed.is_file() else set()
    new = {
        p
        for p in names(root, "ls-files", "-z")
        if is_private_data(p) and hashlib.sha256(p.encode("utf-8", "surrogateescape")).hexdigest() not in allowed
    }
    return sorted(new | {p for p in changed(root) if is_private_data(p)})


def main(argv: list[str]) -> int:
    root = Path(argv[1] if len(argv) > 1 else Path(__file__).resolve().parent.parent)
    found = violations(root)
    for path in found:
        # The path may hold a person's name and CI logs are read by others: print its hash only.
        digest = hashlib.sha256(path.encode("utf-8", "surrogateescape")).hexdigest()
        print(f"private_data@check: data below private/ added or changed: path sha256 {digest}", file=sys.stderr)
    if found:
        print("private_data@check: keep such files out of Git; `git ls-files` shows the tracked paths", file=sys.stderr)
        return 1
    print("check: private data: ok")
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv))
