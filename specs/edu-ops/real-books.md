# The real books: contents that stay on the server

The titles, pages, codes and paper numbers of the books belong to their publisher, so this public repository holds none of them. Its `modules/academy-workbench/tools/edu-ops/data/` holds invented books of the same form (`"invented": true`), on which every test runs. The real files lie on the server alone, in one directory outside every repository, and an installation takes them from there.

## Requirements

- R1: The directory is `EDU_OPS_TEXTBOOK_DIR`, by default `/root/workspace/private/textbook-structure` (0700, files 0600). It holds `textbook-structure.json` (`academy.textbook-structure/2`, the printed contents), `textbook-structure-lms.json` (`academy.textbook-structure-lms/1`, the structures by book code) and `facts.json` (`academy.real-books/1`, what is known of the two).
- R2: `install-worker.sh` copies the two files from there into `data/` of the release and writes their sha256 as `textbooks` into `provenance.json`. Before it builds or changes anything it refuses `install_worker_textbooks_missing` (a file is absent, empty or of another schema), `install_worker_textbooks_invented` (the books of the tests) and `install_worker_textbooks_unfit` (R4 fails). No flag goes round it, and no installation falls back to the invented books. Tests: modules/academy-workbench/tools/edu-ops/tests/install-record.test.ts (`install_worker_takes_the_real_books_and_names_their_digests`, `install_worker_refuses_the_invented_books_and_none_and_changes_nothing`).
- R3: `gang-a-install` puts the same two files into each release that it builds, and names their sha256 as `textbooks` in its `provenance.json`; it refuses `textbooks_missing`, `textbooks_invented` and `textbooks_unfit` (R5 fails) and then no release is left. A release is built once for a commit and keeps the books it was built with, so that what was rehearsed is what is installed: books that were read anew arrive with the next commit. Tests: scripts/tests/test_gang_a_install.py (`test_i1_the_real_books_of_the_host_go_into_a_release_and_nothing_else_does`, `test_i1_the_invented_books_or_none_are_refused_before_anything_is_changed`, `test_i1_books_that_are_gone_stop_the_next_install_and_the_release_stays`).
- R4: `scripts/check-real-books.ts` holds the real files against `facts.json`: the file names of all pinned books; the numbers of books, units, chapters, sections, papers and pages; that known books agree with their printed contents; joined, repeated and second-volume units; versions of one book; the fields and what no field may hold; and named units, labels and courses as the tools are asked for them. These were tests on the real data until 2026-12-31; they run on the server at each installation of `edu-ops`, and so before each rehearsal of a new `gang-a`. It prints counts and the names of facts, never a title. Tests of the check itself: modules/academy-workbench/tools/edu-ops/tests/check-real-books.test.ts.
- R5: `modules/gang-a/contract/store/check-books.ts` asks of every real book in a built release what the store asks (R57): it has units, each after its parent, in batches of at most 64. `gang-a-install` runs it in the release, so `rehearse` and `update` do too. Tests: modules/gang-a/contract/tests/books.test.ts.
- R6: `scripts/build-textbook-structure.ts` and `scripts/build-textbook-structure-lms.ts` write into the directory of R1 unless `--out` names another file, and refuse `textbook_structure_out_in_repository` for `data/` of the repository. Whoever changes the files changes `facts.json` with them: until then R4 stops every installation. Tests: modules/academy-workbench/tools/edu-ops/tests/textbook-structure-pinned.test.ts.

## By hand

```sh
bun modules/academy-workbench/tools/edu-ops/scripts/check-real-books.ts   # {"ok":true,"failed":0,"first":[]}
```

The directory must be in the nightly encrypted copy of the server: no other place holds the files.
