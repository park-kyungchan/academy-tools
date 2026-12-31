# Academy tools

Tools that one mathematics teacher uses for his lessons at an academy in Korea: reading and preparing papers, writing the record of a
lesson, keeping a student's memory, and the page he works on in class. They run on his own server; they are of no use without it.

**No student is in here.** Every person, record, score and book in this repository is invented. Three things are not: the public web
address of the academy's learning system with the forms of its requests, because the tools speak to it with the teacher's own login;
some printed codes of papers; and dated rules that the teacher gave for his own work. Records of real students, the
contents of real books, credentials and the settings of the server lie on the server alone, outside every repository, and never enter an issue, a pull request or a log. Found something that looks real? Please tell the owner in private instead of opening an issue.

| Part | What it is |
| --- | --- |
| `modules/academy-workbench/tools/edu-ops`, `edu-ops-pdf` | the command line for the academy's server: papers, lesson plan, lesson record, print |
| `crates/` | Rust: domain rules, sources, the ledger of saves, the memory command `edu-academy-memory` |
| `modules/gang-a`, `apps/gang-a-android` | the page for the lesson, its service and runner, and its Android shell |
| `apps/academy/` | the client of the academy's server that the tools share, and older applications |
| `ontology/`, `specs/`, `docs/` | schemas, contracts with their tests, notes |
| `content/skills/` | instructions for the agents that help the teacher |
| `deploy/`, `scripts/` | installation on the server, and the checks |

One check, from any directory:

```sh
./check              # everything
./check python       # or one part: python, typescript, rust
```

The job `rust` of the workflow `CI` runs the same file and is required for every change. A passed check allows no call to the academy's server,
no installation and no message to a parent: those are decided by the owner. How to work here: [AGENTS.md](AGENTS.md); how a change is
reviewed: [REVIEW.md](REVIEW.md); fixtures of the Rust crates: [docs/fixture-ownership.md](docs/fixture-ownership.md).

No licence is given: the code is public to be read, and all rights stay with its owner.
