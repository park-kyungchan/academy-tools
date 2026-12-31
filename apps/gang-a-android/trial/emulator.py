"""The trial app on an emulated phone, against an invented page served from here.

emulator.py <apk> <directory for pictures>; started by emulator.sh. The app is the one that would be installed: it is not
debuggable and carries nothing for tests. So all is seen from outside: the page tells its own measures to this server, Android tells
what stands on the screen, and a picture is kept of each state. Every scene starts the app anew and ends with its own verdict.
"""

import json
import os
import re
import subprocess
import sys
import threading
import time
import traceback
import xml.etree.ElementTree as ET
from collections import Counter
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

APP = "kr.ganga.lesson.test"
PORT, OTHER = 18444, 18445
HERE = Path(__file__).resolve().parent
FILES = {"/": ("page.html", "text/html"), "/page.js": ("page.js", "text/javascript"), "/look.css": ("look.css", "text/css")}
SCREEN, COVER = (1080, 2640), (720, 748)


class World:
    """What the server does next, and what it was told last."""

    state: dict = {}
    told_at = 0.0
    order: dict = {}
    late = False
    held: set[str] = set()
    strays: list[str] = []


class Page(BaseHTTPRequestHandler):
    def log_message(self, *_: object) -> None: ...

    def answer(self, kind: str, body: bytes, status: int = 200) -> None:
        try:
            self.send_response(status)
            self.send_header("Content-Type", kind)
            self.send_header("Content-Length", str(len(body)))
            self.send_header("Cache-Control", "no-store")
            self.end_headers()
            self.wfile.write(body)
        except OSError:
            pass  # the app gave this try up

    def do_GET(self) -> None:
        end = time.monotonic() + 90
        while self.path in World.held and time.monotonic() < end:
            time.sleep(0.1)
        if self.path == "/late.svg":
            return self.answer("image/svg+xml", b'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1 1"><rect width="1" height="1"/></svg>')
        if self.path not in FILES:
            return self.answer("text/plain", b"", 404)
        name, kind = FILES[self.path]
        body = (HERE / name).read_bytes()
        if World.late:
            body = body.replace(b"<!--late-->", b'<img src="late.svg" alt="">')
        self.answer(kind, body)

    def do_POST(self) -> None:
        World.state = json.loads(self.rfile.read(int(self.headers["Content-Length"])))
        World.told_at = time.monotonic()
        order, World.order = World.order, {}
        self.answer("application/json", json.dumps(order).encode())


class Stray(Page):
    """Another server on the same machine: the app must never reach it."""

    def do_GET(self) -> None:
        World.strays.append(self.path)
        self.answer("text/plain", b"stray")


def adb(*words: str, check: bool = True) -> str:
    done = subprocess.run(["adb", *words], capture_output=True, text=True, timeout=90)
    if check and done.returncode:
        raise AssertionError(f"adb {' '.join(words)}: {done.stdout}{done.stderr}")
    return done.stdout


def shell(line: str, check: bool = True) -> str:
    return adb("shell", line, check=check)


def wait(what: str, look, seconds: float):
    end = time.monotonic() + seconds
    while True:
        found = look()
        if found:
            return found
        if time.monotonic() > end:
            raise AssertionError(f"not within {seconds:.0f} s: {what}; the page said last {World.state}")
        time.sleep(0.4)


def now(**wanted: object) -> dict | None:
    """The present state of the page, not one from before the call."""
    asked = time.monotonic()
    while time.monotonic() < asked + 2:
        if World.told_at > asked:
            return World.state if all(World.state[k] == v for k, v in wanted.items()) else None
        time.sleep(0.05)
    return None


def page(what: str = "the page tells its state", seconds: float = 30, **wanted: object) -> dict:
    return wait(what, lambda: now(**wanted), seconds)


def notice() -> str | None:
    """The words of the app's own notice, or None while it is not there. The app must be in front, or this would say nothing."""
    for _ in range(6):
        shell("rm -f /data/local/tmp/seen.xml; uiautomator dump /data/local/tmp/seen.xml", check=False)
        seen = shell("cat /data/local/tmp/seen.xml", check=False)
        if seen.startswith("<?xml"):
            nodes = [n for n in ET.fromstring(seen).iter("node") if n.get("package") == APP]
            if nodes:
                return next((n.get("text") for n in nodes if n.get("resource-id", "").endswith(":id/what")), None)
        time.sleep(1)
    (OUT / "seen.xml").write_text(seen)
    raise AssertionError("the app is not in front, or Android does not say what is on the screen")


def keyboard() -> int | None:
    """The upper edge of the keyboard on the screen, as Android's window manager has it."""
    tops = re.findall(r"type=ime\b[^\n]*?frame=\[\d+,(\d+)\]\[\d+,(\d+)\][^\n]*?visible=true", shell("dumpsys window"))
    tops = [int(top) for top, bottom in tops if int(bottom) > int(top) > 0]
    return Counter(tops).most_common(1)[0][0] if tops else None


def picture(name: str) -> None:
    done = subprocess.run(["adb", "exec-out", "screencap", "-p"], capture_output=True, timeout=60)
    (OUT / f"{name}.png").write_bytes(done.stdout)


def line(on: bool) -> None:
    if on:
        adb("reverse", f"tcp:{PORT}", f"tcp:{PORT}")
    else:
        adb("reverse", "--remove", f"tcp:{PORT}", check=False)


def size(width: int, height: int, density: int) -> None:
    shell(f"wm size {width}x{height}; wm density {density}")


def tap_icon() -> None:
    """As the launcher does it, so an app that Android ended comes back with what it had kept."""
    shell(f"am start -a android.intent.action.MAIN -c android.intent.category.LAUNCHER -n {APP}/kr.ganga.lesson.Lesson")


def fresh(online: bool = True, late: bool = False, held: tuple[str, ...] = ()) -> None:
    shell(f"am force-stop {APP}")
    shell("settings put system user_rotation 0")
    size(*SCREEN, 420)
    World.order, World.late, World.held, World.state = {}, late, set(held), {}
    line(online)
    tap_icon()


def whole(state: dict, screen: tuple[int, int]) -> None:
    """The page has every pixel of the screen; CSS pixels are cut to whole ones, hence the room of one of them."""
    got = (state["width"] * state["dpr"], state["height"] * state["dpr"])
    assert all(abs(a - b) <= state["dpr"] + 1 for a, b in zip(got, screen)), f"the page has {got} of {screen}"


def type_clear_of_the_keyboard(screen: tuple[int, int], name: str, text: str) -> dict:
    before = page()
    shell(f"input tap {before['field']['x'] * before['dpr']:.0f} {before['field']['y'] * before['dpr']:.0f}")
    wait("the keyboard", keyboard, 30)
    time.sleep(2)
    shell(f"input text {text}")
    after = wait("the typed words", lambda: (s := now()) and text in s["words"] and s, 15)
    top = keyboard()
    picture(name)
    assert top, "the keyboard went"
    bottom, height = after["field"]["bottom"] * after["dpr"], after["height"] * after["dpr"]
    assert bottom <= top, f"the field ends at {bottom:.0f}, the keyboard begins at {top}"
    assert abs(height - top) <= after["dpr"] + 1, f"the page ends at {height:.0f}, the keyboard begins at {top}: made smaller twice, or not"
    shell("input keyevent KEYCODE_BACK")
    closed = wait("the whole page again", lambda: (s := now()) and s["height"] * s["dpr"] >= screen[1] - s["dpr"] - 1 and s, 15)
    assert closed["load"] == before["load"], "the page was loaded anew"
    print(f"   {screen}: field ends at {bottom:.0f}, page at {height:.0f}, keyboard begins at {top}")
    return closed


# ---- The scenes ----


def the_page_opens_on_the_whole_screen() -> None:
    fresh()
    state = page(seconds=60, finished=True)
    assert notice() is None, "the notice covers the page"
    picture("1-open")
    whole(state, SCREEN)


def no_other_address_is_reached() -> None:
    fresh()
    page()
    others = {"127.0.0.1": "the same host, another port", "10.0.2.2": "another host"}
    adb("reverse", f"tcp:{OTHER}", f"tcp:{OTHER}")
    for host, which in others.items():
        ask = f"printf 'GET /control-{host} HTTP/1.0\\r\\n\\r\\n' | toybox nc -w 5 {host} {OTHER}"
        wait(f"the control: the phone itself reaches {which}", lambda: "stray" in shell(ask, check=False), 40)
    World.order = {"try": [f"http://{host}:{OTHER}/from-the-page" for host in others]}
    page("the page has tried both", 60, tried=2)
    came = [path for path in World.strays if "from-the-page" in path]
    assert not came, f"reached: {came}"
    assert len(World.strays) >= 2, "the control never came"


def the_keyboard_covers_nothing() -> None:
    fresh()
    type_clear_of_the_keyboard(SCREEN, "2-keyboard", "inventedthought")


def turning_and_another_size_keep_the_words() -> None:
    fresh()
    before = type_clear_of_the_keyboard(SCREEN, "2-keyboard-again", "halfwritten")

    def same(state: dict, where: str) -> None:
        assert state["load"] == before["load"], f"{where}: the page was loaded anew"
        assert state["words"] == before["words"], f"{where}: '{before['words']}' became '{state['words']}'"

    shell("settings put system user_rotation 1")
    turned = wait("the page lies on its side", lambda: (s := now()) and s["width"] > s["height"] and s, 20)
    time.sleep(1)
    picture("3-turned")
    same(turned, "turned")
    whole(page(), (SCREEN[1], SCREEN[0]))
    shell("settings put system user_rotation 0")
    wait("upright again", lambda: (s := now()) and s["width"] < s["height"], 20)

    size(*COVER, 340)
    wait("the size of the cover", lambda: (s := now()) and abs(s["width"] * s["dpr"] - COVER[0]) <= s["dpr"] + 1, 20)
    time.sleep(1)
    picture("4-cover")
    same(page(), "on the cover")
    whole(page(), COVER)
    before = type_clear_of_the_keyboard(COVER, "5-cover-keyboard", "more")
    size(*SCREEN, 420)
    wait("open again", lambda: (s := now()) and abs(s["width"] * s["dpr"] - SCREEN[0]) <= s["dpr"] + 1, 20)
    same(page(), "open again")


def an_open_page_outlives_a_cut_line() -> None:
    fresh()
    before = page(finished=True)
    line(False)
    time.sleep(10)
    assert time.monotonic() - World.told_at > 8, "the line was never cut"
    assert notice() is None, "the notice covers a page he works on"
    line(True)
    assert page("the page speaks again")["load"] == before["load"], "the page was loaded anew"


def without_a_line_the_notice_comes_and_goes_by_itself() -> None:
    fresh(online=False)
    said = wait("the notice", notice, 30)
    picture("6-notice")
    assert not World.state, "the line was never cut"
    line(True)
    page("the page comes by itself")
    assert notice() is None, "the notice stays"
    picture("7-back")
    print(f"   it said: {' '.join(said.split())}")


def a_page_that_finishes_late_is_not_covered() -> None:
    fresh(late=True, held=("/late.svg",))
    first = page()
    began, looks = time.monotonic(), 0
    while time.monotonic() < began + 20:  # the app's patience is 8 seconds and it looks every 5
        assert notice() is None, f"covered after {time.monotonic() - began:.0f} s"
        looks += 1
    state = page()
    picture("8-late")
    assert not state["finished"], "the page was finished: this scene proved nothing"
    assert state["load"] == first["load"], "the page was loaded anew"
    World.held = set()
    assert page("the page finishes", finished=True)["load"] == first["load"], "the page was loaded anew at its end"
    print(f"   open and unfinished for {time.monotonic() - began:.0f} s, looked at {looks} times")


def an_empty_page_brings_the_notice() -> None:
    fresh(held=("/page.js",))
    wait("the notice over the empty page", notice, 40)
    picture("9-empty")
    World.held = set()
    page("the page, once its script came")
    wait("the notice goes", lambda: notice() is None, 15)


def his_place_comes_back_after_android_ended_the_app() -> None:
    fresh()
    page()
    World.order = {"go": "#/2/invented"}
    before = page("the second pupil", place="#/2/invented")
    old = shell(f"pidof {APP}").strip()
    shell("input keyevent KEYCODE_HOME")

    def ended() -> bool:
        shell(f"am kill {APP}")
        return not shell(f"pidof {APP}", check=False).strip()

    wait("Android ends the app", ended, 60)
    World.state = {}
    tap_icon()
    after = page("the page after the end", 60)
    assert shell(f"pidof {APP}").strip() != old and after["load"] != before["load"], "the app was never ended"
    assert after["place"] == before["place"], f"he stood at {before['place']} and is at {after['place'] or 'the first page'}"
    assert notice() is None, "the notice covers the page"
    picture("10-place")


def android_calls_it_the_trial_app() -> None:
    """The icon itself is for whoever looks at the picture."""
    shell(f"am start -a android.settings.APPLICATION_DETAILS_SETTINGS -d package:{APP}")
    dump = "uiautomator dump /data/local/tmp/seen.xml >/dev/null; cat /data/local/tmp/seen.xml; rm -f /data/local/tmp/seen.xml"
    wait("its name in Android's settings", lambda: "Gang-A 시험" in shell(dump, check=False), 40)
    time.sleep(2)
    picture("11-icon")


SCENES = [
    the_page_opens_on_the_whole_screen, a_page_that_finishes_late_is_not_covered, an_empty_page_brings_the_notice,
    without_a_line_the_notice_comes_and_goes_by_itself, an_open_page_outlives_a_cut_line, the_keyboard_covers_nothing,
    turning_and_another_size_keep_the_words, his_place_comes_back_after_android_ended_the_app, no_other_address_is_reached,
    android_calls_it_the_trial_app,
]


def main() -> int:
    for port, kind in ((PORT, Page), (OTHER, Stray)):
        threading.Thread(target=ThreadingHTTPServer(("127.0.0.1", port), kind).serve_forever, daemon=True).start()
    adb("install", APK)
    # The keyboard of the screen, no animation, and no window of Android's own over the app because the machine is slow.
    for setting in ("secure show_ime_with_hard_keyboard 1", "system accelerometer_rotation 0", "global window_animation_scale 0",
                    "global transition_animation_scale 0", "global animator_duration_scale 0", "global hide_error_dialogs 1",
                    "secure stylus_handwriting_enabled 0", "secure immersive_mode_confirmations confirmed"):
        shell(f"settings put {setting}")
    shell("svc power stayon true; wm dismiss-keyguard; input keyevent KEYCODE_HOME", check=False)
    print("WebView:", " ".join(re.findall(r"Current WebView package[^\n]*", shell("dumpsys webviewupdate"))), flush=True)
    rows = []
    for scene in SCENES:
        began, name = time.monotonic(), scene.__name__.replace("_", " ")
        try:
            scene()
            verdict = "holds"
        except Exception as fault:  # each scene has its verdict; one that fails does not hide the next
            verdict = f"FAILS: {fault}"
            if not isinstance(fault, AssertionError):
                traceback.print_exc()
            picture(f"fault-{scene.__name__}")
            (OUT / f"fault-{scene.__name__}.txt").write_text(shell("dumpsys window; logcat -d -t 400", check=False))
        rows.append((name, verdict))
        print(f"{verdict[:5]}  {name} ({time.monotonic() - began:.0f} s){verdict[5:]}", flush=True)
    if summary := os.environ.get("GITHUB_STEP_SUMMARY"):
        with open(summary, "a") as to:
            to.write("### On the emulated phone\n" + "".join(f"- {name}: {verdict}\n" for name, verdict in rows))
    return any(verdict != "holds" for _, verdict in rows)


if __name__ == "__main__":
    APK, OUT = sys.argv[1], Path(sys.argv[2])
    sys.exit(main())
