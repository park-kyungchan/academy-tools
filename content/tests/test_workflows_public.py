"""The repository is public: what a run holds, prints or uploads is open to everybody, and a stranger can open a pull request."""
import pathlib
import re
import unittest

ROOT = pathlib.Path(__file__).resolve().parents[2]
FOLDER = ROOT / ".github" / "workflows"
RUNNERS = {"ubuntu-latest", "ubuntu-24.04"}


def without_comments(text):
    return "\n".join(line for line in text.splitlines() if not line.lstrip().startswith("#"))


def faults(text):
    """What a workflow must not have in a public repository."""
    text, found = without_comments(text), []
    if re.search(r"\bpull_request_target\b|\bworkflow_run\b", text):
        found.append("trigger")
    if re.search(r"\bsecrets\b", text):
        found.append("secret")
    if re.search(r"^\s*environment:", text, re.M):
        found.append("environment")
    if not re.search(r"^permissions:\n  contents: read\n(?! )", text + "\n", re.M) or len(re.findall(r"\bpermissions\b", text)) != 1:
        found.append("permissions")
    if set(re.findall(r"^\s*runs-on:\s*(.*?)\s*$", text, re.M)) - RUNNERS:
        found.append("runner")
    if [u for u in re.findall(r"^\s*(?:- )?uses:\s*(\S+)", text, re.M) if not re.fullmatch(r"\./\.github/workflows/[a-z-]+\.yml|[\w./-]+@[0-9a-f]{40}", u)]:
        found.append("pin")
    if re.search(r"\${{[^}]*github\.(event\.(pull_request\.(title|body|head\.(ref|label))|issue|comment|review)|head_ref)", text):
        found.append("text of a stranger")
    return found


class Public(unittest.TestCase):
    def test_every_workflow_is_safe_in_a_public_repository(self):
        files = sorted(p for p in FOLDER.iterdir() if p.suffix in (".yml", ".yaml"))
        self.assertTrue(files)
        self.assertEqual({p.name: faults(p.read_text(encoding="utf-8")) for p in files}, {p.name: [] for p in files})

    def test_each_fault_is_found(self):
        good = "on:\n  pull_request:\npermissions:\n  contents: read\njobs:\n  a:\n    runs-on: ubuntu-latest\n    steps:\n      - uses: a/b@" + "0" * 40 + "\n"
        self.assertEqual(faults(good), [])
        for fault, text in (
            ("trigger", good.replace("pull_request:", "pull_request_target:")),
            ("secret", good + "        env:\n          X: ${{ secrets.X }}\n"),
            ("secret", good + "    secrets: inherit\n"),
            ("environment", good.replace("    runs-on", "    environment: phone\n    runs-on")),
            ("permissions", good.replace("contents: read", "contents: write")),
            ("permissions", good.replace("  contents: read\n", "  contents: read\n  issues: write\n")),
            ("permissions", good.replace("    runs-on", "    permissions: write-all\n    runs-on")),
            ("permissions", good.replace("permissions:\n  contents: read\n", "")),
            ("runner", good.replace("ubuntu-latest", "ubuntu-latest-8-cores")),
            ("runner", good.replace("ubuntu-latest", "self-hosted")),
            ("pin", good.replace("0" * 40, "v4")),
            ("text of a stranger", good + "      - run: echo ${{ github.event.pull_request.title }}\n"),
        ):
            self.assertEqual(faults(text), [fault], text)

    def test_the_privacy_scan_names_directories_that_are_there(self):
        roots = re.findall(r"CHECK_I6_ROOTS: (\S+)", (FOLDER / "rust.yml").read_text(encoding="utf-8"))
        self.assertEqual(len(roots), 1)
        self.assertEqual([d for d in roots[0].split(":") if not (ROOT / d).is_dir()], [])

    def test_no_run_can_make_the_bundle_with_the_real_address(self):
        text = without_comments((FOLDER / "gang-a-android.yml").read_text(encoding="utf-8"))
        self.assertNotIn("GANGA_ORIGIN", text)
        self.assertNotIn("gangaOrigin", text)
        build = (ROOT / "apps/gang-a-android/build.gradle.kts").read_text(encoding="utf-8")
        self.assertIn('require(!providers.environmentVariable("GITHUB_ACTIONS").isPresent || Regex(', build)


if __name__ == "__main__":
    unittest.main()
