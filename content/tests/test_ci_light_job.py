# spec: specs/check.md#R18
# spec: specs/check.md#R19
# spec: specs/check.md#R20
import itertools
import os
import re
import subprocess
import tempfile
import textwrap
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
RUST_YML = ROOT / ".github/workflows/rust.yml"
CACHE_YML = ROOT / ".github/workflows/cache.yml"

EXPECTED_PATH_LISTS = {
    "python": (
        "'*.py' 'crates/edu-academy-teacher/harness/**' "
        "'crates/edu-academy-teacher/tests/fixtures/**' 'evals/lesson/**' "
        "'check' '.github/workflows/rust.yml' "
        "':!imported/**' ':!docs/**' ':!**/README.md' ':!README.md'"
    ),
    "typescript": (
        "'*.ts' '*.tsx' '*.js' '*.jsx' '*.mts' '*.cts' '*.mjs' '*.cjs' "
        "'**/package.json' 'package.json' '**/bun.lock' 'bun.lock' "
        "'**/tsconfig*.json' 'tsconfig*.json' 'apps/**' 'modules/**' "
        "'releases/**' 'check' '.github/workflows/rust.yml' "
        "':!imported/**' ':!docs/**' ':!**/README.md' ':!README.md'"
    ),
    "cargo": (
        "'*.rs' '**/Cargo.toml' 'Cargo.toml' 'Cargo.lock' "
        "'rust-toolchain.toml' '.cargo/**' 'crates/**' "
        "':!crates/edu-academy-teacher/harness/**' 'ontology/**' 'specs/**' "
        "'scripts/**' 'modules/academy-workbench/tools/edu-ops/src/**' "
        "'modules/academy-workbench/tools/edu-ops-pdf/src/**' "
        "'apps/academy/dc-gang-a/src/**' 'check' '.github/workflows/rust.yml' "
        "':!imported/**' ':!docs/**' ':!**/README.md' ':!README.md'"
    ),
}


def split_jobs(text: str) -> dict[str, str]:
    """Return raw YAML text per job under `jobs:`."""
    lines = text.splitlines(keepends=True)
    jobs_idx = next(i for i, line in enumerate(lines) if line.rstrip("\r\n") == "jobs:")
    jobs: dict[str, list[str]] = {}
    current = None
    for line in lines[jobs_idx + 1 :]:
        if line.strip() and not line.startswith(" ") and not line.startswith("#"):
            break
        match = re.match(r"^  ([A-Za-z0-9_-]+):\s*$", line)
        if match:
            current = match.group(1)
            jobs[current] = [line]
        elif current is not None:
            jobs[current].append(line)
    return {name: "".join(body) for name, body in jobs.items()}


def split_steps(job_text: str) -> list[str]:
    """Return raw YAML text for each step inside a job."""
    lines = job_text.splitlines(keepends=True)
    steps_idx = next(i for i, line in enumerate(lines) if line.rstrip("\r\n") == "    steps:")
    steps: list[list[str]] = []
    for line in lines[steps_idx + 1 :]:
        if line.startswith("      - "):
            steps.append([line])
        elif steps and (line.startswith("        ") or line.strip() == "" or line.lstrip().startswith("#")):
            steps[-1].append(line)
    return ["".join(s) for s in steps]


def find_step(job_text: str, name: str) -> str:
    for step in split_steps(job_text):
        if re.search(rf"^      - name: {re.escape(name)}\s*$", step, re.M):
            return step
    raise AssertionError(f"step {name!r} not found")


def extract_run_block(step_text: str) -> str:
    lines = step_text.splitlines(keepends=True)
    for i, line in enumerate(lines):
        if line.rstrip("\r\n") == "        run: |":
            body = []
            for rest in lines[i + 1 :]:
                if rest.strip() == "" or rest.startswith("          "):
                    body.append(rest[10:] if rest.startswith("          ") else "\n")
                else:
                    break
            return "".join(body)
    raise AssertionError(f"run block not found in step:\n{step_text}")


def extract_path_lists(text: str) -> dict[str, str]:
    found = {}
    for line in text.splitlines():
        match = re.search(r'git diff --quiet "\$compare" HEAD -- (.+?) \|\| rc=\$\?$', line.strip())
        if match:
            spec = match.group(1).strip()
            if "'*.py'" in spec:
                found["python"] = spec
            elif "'*.ts'" in spec:
                found["typescript"] = spec
            elif "'*.rs'" in spec:
                found["cargo"] = spec
    return found


def parse_github_output(path: Path) -> dict[str, str]:
    out = {}
    if path.exists():
        for line in path.read_text(encoding="utf-8").splitlines():
            if "=" in line:
                key, value = line.split("=", 1)
                out[key] = value
    return out


class WorkflowContractTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.rust_text = RUST_YML.read_text(encoding="utf-8")
        cls.cache_text = CACHE_YML.read_text(encoding="utf-8")
        cls.jobs = split_jobs(cls.rust_text)
        cls.light_pin_script = extract_run_block(find_step(cls.jobs["light"], "Pin commit"))
        cls.light_scope_script = extract_run_block(find_step(cls.jobs["light"], "Scope check"))
        cls.ts_verify_script = extract_run_block(find_step(cls.jobs["typescript"], "Verify pinned commit"))
        cls.cargo_verify_script = extract_run_block(find_step(cls.jobs["cargo"], "Verify pinned commit"))
        cls.rust_gate_script = extract_run_block(find_step(cls.jobs["rust"], "All prescribed checks succeeded"))

    def init_repo(self) -> Path:
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        repo = Path(tmp.name)
        self.git(repo, "init", "-q", "-b", "main")
        self.write(repo, "docs/start.md", "start\n")
        self.commit(repo, "init")
        return repo

    def git(self, repo: Path, *args: str) -> str:
        proc = subprocess.run(
            [
                "git",
                "-C",
                str(repo),
                "-c",
                "user.name=t",
                "-c",
                "user.email=t@example.invalid",
                "-c",
                "commit.gpgsign=false",
                "-c",
                "core.hooksPath=/dev/null",
                *args,
            ],
            check=True,
            capture_output=True,
            text=True,
        )
        return proc.stdout.strip()

    def write(self, repo: Path, rel: str, content: str):
        target = repo / rel
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_text(content, encoding="utf-8")

    def commit(self, repo: Path, message: str) -> str:
        self.git(repo, "add", "-A")
        self.git(repo, "commit", "-q", "-m", message)
        return self.git(repo, "rev-parse", "HEAD")

    def make_merge(self, repo: Path, files: dict[str, str], *, parent1: str | None = None) -> tuple[str, str]:
        base = self.git(repo, "rev-parse", "HEAD")
        if parent1 is not None:
            self.git(repo, "checkout", "-q", "--detach", parent1)
            base = parent1
        self.git(repo, "checkout", "-q", "-b", "side-" + base[:6])
        for rel, content in files.items():
            self.write(repo, rel, content)
        self.commit(repo, "side")
        self.git(repo, "checkout", "-q", "--detach", base)
        self.git(repo, "merge", "-q", "--no-ff", "side-" + base[:6], "-m", "merge")
        head = self.git(repo, "rev-parse", "HEAD")
        return base, head

    def run_bash(
        self,
        script: str,
        *,
        cwd: Path,
        env_extra: dict[str, str] | None = None,
        with_output: bool = True,
    ) -> tuple[subprocess.CompletedProcess, dict[str, str]]:
        out_file = cwd / ".gh-output"
        if out_file.exists():
            out_file.unlink()
        env = os.environ.copy()
        env.pop("GITHUB_EVENT_NAME", None)
        env.pop("GITHUB_REF", None)
        if with_output:
            env["GITHUB_OUTPUT"] = str(out_file)
        if env_extra:
            env.update(env_extra)
        proc = subprocess.run(
            ["bash", "-c", script],
            cwd=cwd,
            env=env,
            capture_output=True,
            text=True,
        )
        return proc, parse_github_output(out_file) if with_output else {}

    def run_scope(
        self,
        repo: Path,
        event_name: str,
        ref: str = "refs/pull/1/merge",
        *,
        env_extra: dict[str, str] | None = None,
    ) -> dict[str, str]:
        extra = {"GITHUB_EVENT_NAME": event_name, "GITHUB_REF": ref}
        if env_extra:
            extra.update(env_extra)
        proc, outputs = self.run_bash(self.light_scope_script, cwd=repo, env_extra=extra)
        self.assertEqual(proc.returncode, 0, f"scope failed:\nstdout={proc.stdout}\nstderr={proc.stderr}")
        self.assertEqual(set(outputs.keys()), {"run_python", "run_typescript", "run_cargo"})
        return outputs

    def set_origin_main(self, repo: Path, main_sha: str | None = None):
        target = main_sha or self.git(repo, "rev-parse", "main")
        self.git(repo, "update-ref", "refs/remotes/origin/main", target)

    def test_light_scope_by_changed_paths(self):
        cases = [
            ("docs only", {"docs/note.md": "hi\n", "README.md": "r\n", "sub/README.md": "sr\n"}, "false", "false", "false"),
            ("python only", {"scripts/tool.py": "x = 1\n"}, "true", "false", "true"),
            ("pure python file", {"top.py": "x = 1\n"}, "true", "false", "false"),
            ("typescript only", {"src/a.ts": "export const a = 1;\n"}, "false", "true", "false"),
            ("rust only", {"src/lib.rs": "fn f() {}\n"}, "false", "false", "true"),
            ("imported only", {"imported/a.py": "x\n", "imported/b.ts": "x\n", "imported/c.rs": "x\n"}, "false", "false", "false"),
            ("workflow itself", {".github/workflows/rust.yml": "name: CI\n"}, "true", "true", "true"),
        ]
        for label, files, exp_py, exp_ts, exp_cargo in cases:
            with self.subTest(case=label):
                repo = self.init_repo()
                self.make_merge(repo, files)
                got = self.run_scope(repo, "pull_request")
                self.assertEqual(got, {"run_python": exp_py, "run_typescript": exp_ts, "run_cargo": exp_cargo})

    def test_light_scope_train_candidate_parent_rules(self):
        # Valid 2-parent merge on refs/remotes/origin/main tip: scoped decision runs.
        repo = self.init_repo()
        base, _ = self.make_merge(repo, {"docs/a.md": "a\n"})
        self.set_origin_main(repo, base)
        self.assertEqual(
            self.run_scope(repo, "push", "refs/heads/train/1"),
            {"run_python": "false", "run_typescript": "false", "run_cargo": "false"},
        )

        # Wrong first parent (refs/remotes/origin/main moved ahead): all three run.
        repo = self.init_repo()
        old_main = self.git(repo, "rev-parse", "HEAD")
        self.write(repo, "docs/moved.md", "m\n")
        new_main = self.commit(repo, "main moved")
        self.make_merge(repo, {"docs/a.md": "a\n"}, parent1=old_main)
        self.set_origin_main(repo, new_main)
        self.assertEqual(
            self.run_scope(repo, "push", "refs/heads/train/2"),
            {"run_python": "true", "run_typescript": "true", "run_cargo": "true"},
        )

        # Single-parent commit on train branch: all three run.
        repo = self.init_repo()
        base = self.git(repo, "rev-parse", "HEAD")
        self.write(repo, "docs/single.md", "s\n")
        self.commit(repo, "single")
        self.set_origin_main(repo, base)
        self.assertEqual(
            self.run_scope(repo, "push", "refs/heads/train/3"),
            {"run_python": "true", "run_typescript": "true", "run_cargo": "true"},
        )

        # Three-parent (octopus) merge on train branch: all three run.
        repo = self.init_repo()
        base = self.git(repo, "rev-parse", "HEAD")
        self.git(repo, "checkout", "-q", "-b", "s1", base)
        self.write(repo, "docs/s1.md", "1\n")
        self.commit(repo, "s1")
        self.git(repo, "checkout", "-q", "-b", "s2", base)
        self.write(repo, "docs/s2.md", "2\n")
        self.commit(repo, "s2")
        self.git(repo, "checkout", "-q", "--detach", base)
        self.git(repo, "merge", "-q", "--no-ff", "s1", "s2", "-m", "octopus")
        self.set_origin_main(repo, base)
        self.assertEqual(
            self.run_scope(repo, "push", "refs/heads/train/4"),
            {"run_python": "true", "run_typescript": "true", "run_cargo": "true"},
        )

        # Absent refs/remotes/origin/main: all three run.
        repo = self.init_repo()
        self.make_merge(repo, {"docs/a.md": "a\n"})
        self.assertEqual(
            self.run_scope(repo, "push", "refs/heads/train/5"),
            {"run_python": "true", "run_typescript": "true", "run_cargo": "true"},
        )

    def test_light_scope_train_candidate_origin_main_absent(self):
        repo = self.init_repo()
        self.make_merge(repo, {"docs/a.md": "a\n"})
        check = subprocess.run(
            ["git", "-C", str(repo), "rev-parse", "--verify", "--quiet", "refs/remotes/origin/main"],
            capture_output=True,
        )
        self.assertNotEqual(check.returncode, 0)
        self.assertEqual(
            self.run_scope(repo, "push", "refs/heads/train/absent"),
            {"run_python": "true", "run_typescript": "true", "run_cargo": "true"},
        )

    def test_light_scope_train_candidate_origin_main_older(self):
        repo = self.init_repo()
        older_main = self.git(repo, "rev-parse", "HEAD")
        self.write(repo, "docs/moved.md", "m\n")
        first_parent = self.commit(repo, "main moved ahead")
        self.make_merge(repo, {"docs/a.md": "a\n"}, parent1=first_parent)
        self.set_origin_main(repo, older_main)
        self.assertEqual(
            self.run_scope(repo, "push", "refs/heads/train/older"),
            {"run_python": "true", "run_typescript": "true", "run_cargo": "true"},
        )

    def test_light_scope_train_candidate_origin_main_newer(self):
        repo = self.init_repo()
        first_parent = self.git(repo, "rev-parse", "HEAD")
        self.write(repo, "docs/moved.md", "m\n")
        newer_main = self.commit(repo, "main moved ahead")
        self.make_merge(repo, {"docs/a.md": "a\n"}, parent1=first_parent)
        self.set_origin_main(repo, newer_main)
        self.assertEqual(
            self.run_scope(repo, "push", "refs/heads/train/newer"),
            {"run_python": "true", "run_typescript": "true", "run_cargo": "true"},
        )

    def test_light_job_has_no_ls_remote_or_credentials(self):
        light_job = self.jobs["light"]
        for forbidden in ("ls-remote", "secrets.", "github.token"):
            self.assertNotIn(forbidden, light_job)

    def test_light_scope_events_and_unreadable_parent(self):
        repo = self.init_repo()
        self.make_merge(repo, {"docs/only.md": "o\n"})
        for event, ref, expected in [
            ("schedule", "refs/heads/main", {"run_python": "true", "run_typescript": "true", "run_cargo": "true"}),
            ("workflow_dispatch", "refs/heads/feat", {"run_python": "true", "run_typescript": "true", "run_cargo": "true"}),
            ("push", "refs/heads/main", {"run_python": "true", "run_typescript": "true", "run_cargo": "true"}),
            ("pull_request", "refs/pull/9/merge", {"run_python": "false", "run_typescript": "false", "run_cargo": "false"}),
            ("workflow_call", "refs/heads/feat", {"run_python": "false", "run_typescript": "false", "run_cargo": "false"}),
        ]:
            with self.subTest(event=event, ref=ref):
                self.assertEqual(self.run_scope(repo, event, ref), expected)

        # Root commit (no readable HEAD^1): all three run.
        root_repo = self.init_repo()
        for event, ref in [
            ("pull_request", "refs/pull/1/merge"),
            ("workflow_call", "refs/heads/main"),
            ("push", "refs/heads/train/1"),
        ]:
            with self.subTest(event=event, root=True):
                self.assertEqual(
                    self.run_scope(root_repo, event, ref),
                    {"run_python": "true", "run_typescript": "true", "run_cargo": "true"},
                )

    def test_light_scope_git_diff_error_runs_everything(self):
        repo = self.init_repo()
        self.make_merge(repo, {"docs/only.md": "o\n"})
        real_git = subprocess.check_output(["which", "git"], text=True).strip()
        fake_bin = tempfile.TemporaryDirectory()
        self.addCleanup(fake_bin.cleanup)
        wrapper = Path(fake_bin.name) / "git"
        wrapper.write_text(
            textwrap.dedent(
                f"""\
                #!/usr/bin/env bash
                if [ "${{1:-}}" = "diff" ]; then
                  exit 128
                fi
                exec "{real_git}" "$@"
                """
            ),
            encoding="utf-8",
        )
        wrapper.chmod(0o755)
        got = self.run_scope(
            repo,
            "pull_request",
            env_extra={"PATH": f"{fake_bin.name}:{os.environ['PATH']}"},
        )
        self.assertEqual(got, {"run_python": "true", "run_typescript": "true", "run_cargo": "true"})

    def test_light_pin_outputs_head_commit(self):
        repo = self.init_repo()
        head = self.git(repo, "rev-parse", "HEAD")
        proc, outputs = self.run_bash(self.light_pin_script, cwd=repo)
        self.assertEqual(proc.returncode, 0, proc.stderr)
        self.assertEqual(outputs, {"commit": head})

    def test_typescript_and_cargo_verify_pin(self):
        repo = self.init_repo()
        head = self.git(repo, "rev-parse", "HEAD")
        wrong = "0" * 40 if head != "0" * 40 else "1" * 40
        for job, script in [("typescript", self.ts_verify_script), ("cargo", self.cargo_verify_script)]:
            for pin, expect_ok in [(head, True), (wrong, False), ("", False), ("not-a-sha", False)]:
                with self.subTest(job=job, pin=pin):
                    proc, _ = self.run_bash(script, cwd=repo, env_extra={"PINNED_COMMIT": pin}, with_output=False)
                    self.assertEqual(proc.returncode == 0, expect_ok, f"stderr={proc.stderr}")

    def test_rust_gate_all_combinations(self):
        repo = self.init_repo()
        valid_pin = "a" * 40
        results = ("success", "failure", "cancelled", "skipped")
        prescriptions = ("true", "false", "")
        for light_r, ts_r, cargo_r, run_ts, run_cargo in itertools.product(
            results, results, results, prescriptions, prescriptions
        ):
            expected_ok = (
                light_r == "success"
                and run_ts in ("true", "false")
                and run_cargo in ("true", "false")
                and ts_r == ("success" if run_ts == "true" else "skipped")
                and cargo_r == ("success" if run_cargo == "true" else "skipped")
            )
            env = {
                "LIGHT_RESULT": light_r,
                "PINNED_COMMIT": valid_pin,
                "RUN_TYPESCRIPT": run_ts,
                "TYPESCRIPT_RESULT": ts_r,
                "RUN_CARGO": run_cargo,
                "CARGO_RESULT": cargo_r,
            }
            proc, _ = self.run_bash(self.rust_gate_script, cwd=repo, env_extra=env, with_output=False)
            self.assertEqual(
                proc.returncode == 0,
                expected_ok,
                f"combo={env} stdout={proc.stdout!r} stderr={proc.stderr!r}",
            )
            if expected_ok:
                self.assertIn("expected success", proc.stdout)

        # Empty and invalid pins fail even when everything else matches.
        for bad_pin in ("", "abc", "a" * 39, "A" * 40):
            with self.subTest(bad_pin=bad_pin):
                env = {
                    "LIGHT_RESULT": "success",
                    "PINNED_COMMIT": bad_pin,
                    "RUN_TYPESCRIPT": "true",
                    "TYPESCRIPT_RESULT": "success",
                    "RUN_CARGO": "false",
                    "CARGO_RESULT": "skipped",
                }
                proc, _ = self.run_bash(self.rust_gate_script, cwd=repo, env_extra=env, with_output=False)
                self.assertNotEqual(proc.returncode, 0)

    def test_light_privacy_steps_are_unconditional_and_path_lists_match(self):
        light_job = self.jobs["light"]
        for name in ("No new data below private directories", "Privacy scan I6 of the text directories"):
            step = find_step(light_job, name)
            self.assertNotRegex(step, r"(?m)^\s+if:")
        self.assertEqual(extract_path_lists(self.rust_text), EXPECTED_PATH_LISTS)

    def test_workflow_structure_and_cache_caller(self):
        # No cover step, checks: read, REPOSITORY, or GH_TOKEN.
        for forbidden in ("checks: read", "Cover check", "REPOSITORY:", "GH_TOKEN:"):
            self.assertNotIn(forbidden, self.rust_text)
        self.assertEqual(set(self.jobs.keys()), {"light", "typescript", "cargo", "rust"})
        self.assertIn("branches: ['train/**']", self.rust_text)
        self.assertIn("workflow_call:", self.rust_text)
        self.assertIn("workflow_dispatch:", self.rust_text)
        self.assertIn("cron: '0 3 */5 * *'", self.rust_text)
        self.assertIn("uses: ./.github/workflows/rust.yml", self.cache_text)
        self.assertIn("branches: [main]", self.cache_text)
        self.assertIn("contents: read", self.cache_text)
        self.assertNotIn("checks: read", self.cache_text)
        for path in (
            "'Cargo.lock'",
            "'Cargo.toml'",
            "'**/Cargo.toml'",
            "'.cargo/**'",
            "'rust-toolchain.toml'",
            "'.github/workflows/rust.yml'",
        ):
            self.assertIn(path, self.cache_text)


if __name__ == "__main__":
    unittest.main()
