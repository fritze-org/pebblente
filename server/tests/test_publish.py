"""Tests of publish.py. Run: uv run --with cryptography==50.0.1 python -m unittest discover server/tests"""
import base64
import contextlib
import fcntl
import hashlib
import io
import json
import os
import signal
import stat
import sys
import tempfile
import threading
import time
import unittest
from pathlib import Path
from unittest import mock
from urllib.parse import quote

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parent))
import publish  # noqa: E402

SECRET = "GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ"  # RFC 6238
KEY = base64.urlsafe_b64encode(b"12345678901234567890").rstrip(b"=").decode()


def b32(data: bytes) -> str:
    return base64.b32encode(data).decode()


def link(label="Example:alice", secret=SECRET, kind="totp", **params) -> str:
    query = "".join(f"&{k}={quote(str(v))}" for k, v in params.items())
    return f"otpauth://{kind}/{quote(label)}?secret={secret}{query}"


def ente(label="Example:alice", tags=("watch",), trashed=False, **params) -> str:
    return link(label, codeDisplay=json.dumps({"tags": list(tags), "trashed": trashed}), **params)


class ReadCodes(unittest.TestCase):
    def one(self, text: str) -> dict:
        codes, warnings = publish.read_codes([text])
        self.assertEqual(warnings, [])
        self.assertEqual(len(codes), 1)
        return codes[0]

    def refused(self, text: str, reason: str) -> None:
        codes, warnings = publish.read_codes([text])
        self.assertEqual(codes, [])
        self.assertEqual(len(warnings), 1)
        self.assertIn(reason, warnings[0])

    def test_fields(self):
        self.assertEqual(self.one(link()), {
            "name": "Example", "user": "alice", "key": KEY, "digits": 6, "period": 30})
        code = self.one(link(digits=8, period=60, algorithm="SHA1", issuer="Other"))
        self.assertEqual((code["name"], code["user"], code["digits"], code["period"]),
                         ("Other", "alice", 8, 60))
        self.assertEqual(self.one(link(period=255))["period"], 255)
        self.assertEqual(self.one(link(period=1))["period"], 1)
        self.assertEqual(self.one(link(algorithm="Algorithm.sha1"))["key"], KEY)

    def test_names(self):
        for label, issuer, name, user in (
            ("alice", None, "alice", ""),
            ("alice", "Example", "Example", "alice"),
            ("Example:Example", None, "Example", ""),
            ("Example: alice ", None, "Example", "alice"),
            ("a:b:c", "a:b", "a:b", "c"),
            ("", None, "Account", ""),
            ("", "Example", "Example", ""),
            (":alice", None, "alice", ""),
            ("Zürich:Jürgen", None, "Zürich", "Jürgen"),
            ("Two\nlines:x\ty\x07z", None, "Two lines", "x y z"),
            ("C# corner:me", None, "C# corner", "me"),
        ):
            with self.subTest(label=label, issuer=issuer):
                code = self.one(link(label, **({"issuer": issuer} if issuer else {})))
                self.assertEqual((code["name"], code["user"]), (name, user))
        self.assertEqual(self.one(f"otpauth://totp/C#:me?secret={SECRET}")["name"], "C#")

    def test_long_names_are_cut_at_characters(self):
        code = self.one(link("ä" * 30 + ":" + "x" * 47 + "\U0001f511"))
        self.assertEqual(code["name"], "ä" * 24)
        self.assertEqual(code["user"], "x" * 47)
        self.assertEqual(self.one(link("x" * 48))["name"], "x" * 48)
        self.assertEqual(self.one(link("\u20ac" * 17))["name"], "\u20ac" * 16)

    def test_secrets(self):
        for text in (SECRET.lower(), SECRET[:4] + "%20" + SECRET[4:], SECRET[:4] + "-" + SECRET[4:],
                     SECRET + "%3D%3D"):
            self.assertEqual(self.one(link(secret=text))["key"], KEY)
        for size in (1, 2, 3, 4, 5, 20, 63, 64, 65, 200):
            data = bytes(range(size))
            expected = data if size <= 64 else hashlib.sha1(data).digest()
            for text in (b32(data), b32(data).rstrip("=")):
                key = self.one(link(secret=quote(text)))["key"]
                self.assertEqual(publish.unb64(key), expected)
                self.assertNotIn("=", key)
        for text in ("", "A", "ABC", "ABCDEF", "GEZDGNB1", "GEZDGNB!", "%C3%A4", "===="):
            with self.subTest(text=text):
                self.refused(link(secret=text), "invalid secret")
        self.refused("otpauth://totp/Example:alice", "invalid secret")

    def test_unsupported(self):
        self.refused(link(kind="hotp"), "only TOTP")
        self.refused(link(kind="steam"), "only TOTP")
        for algorithm in ("SHA256", "SHA512", "MD5"):
            self.refused(link(algorithm=algorithm), "SHA-1")
        for digits in (5, 7, 10, "x", "-6", "6.0"):
            self.refused(link(digits=digits), "digits")
        for period in (0, 256, 1000, "x", -30, "3e1", "9" * 5000):
            self.refused(link(period=period), "periods")

    def test_unreadable(self):
        for text in ("hello", "https://pebble.example.org/", "otpauth://[totp/x"):
            codes, warnings = publish.read_codes([text])
            self.assertEqual((codes, len(warnings)), ([], 1))
            self.assertNotIn(text, warnings[0])

    def test_warnings_contain_no_secret(self):
        bad = [link(digits=7), link(kind="hotp"), link(secret=SECRET + "1"), SECRET,
               "x" + link(), link(algorithm=SECRET), link(period=SECRET), link(digits=SECRET)]
        _, warnings = publish.read_codes(bad)
        self.assertEqual(len(warnings), len(bad))
        self.assertNotIn(SECRET, "".join(warnings))

    def test_order_and_duplicates(self):
        other = b32(b"other secret")
        codes, _ = publish.read_codes([
            link("beta:x"), link("Alpha:b"), link("alpha:a"), link("beta:x"),
            link("beta:x", secret=other), link("Alpha:b", digits=8)])
        self.assertEqual([(c["name"], c["user"], c["digits"]) for c in codes], [
            ("alpha", "a", 6), ("Alpha", "b", 6), ("Alpha", "b", 8), ("beta", "x", 6), ("beta", "x", 6)])
        self.assertNotEqual(codes[3]["key"], codes[4]["key"])
        self.assertEqual(codes[3:], sorted(codes[3:], key=lambda c: c["key"]))

    def test_at_most_100(self):
        links = [link(f"Service {i:03}") for i in range(105)]
        codes, warnings = publish.read_codes(links)
        self.assertEqual([c["name"] for c in codes], [f"Service {i:03}" for i in range(100)])
        self.assertEqual(warnings, ["only the first 100 of 105 codes are published"])
        self.assertEqual(publish.read_codes(links[:100])[1], [])


class Commands(unittest.TestCase):
    """Runs the commands as the user does, except for the start of a new process."""

    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.dir = Path(temp.name)
        self.www = self.dir / "www"
        self.export = self.dir / "export"
        for name, value in (("CONFIG", self.dir / "sub/config.json"), ("WWW", self.www),
                            ("SOURCE_TIMEOUT", 20)):
            patch = mock.patch.object(publish, name, value)
            patch.start()
            self.addCleanup(patch.stop)
        env = mock.patch.dict(os.environ, {"ENTE_BIN": str(HERE / "fake_ente.sh"),
                                           "FAKE_EXPORT": str(self.export)})
        env.start()
        self.addCleanup(env.stop)

    def call(self, *args, terminal=True) -> tuple[str, str]:
        """Returns (output, error message or warnings)."""
        out, err = io.StringIO(), io.StringIO()
        out.isatty = lambda: terminal
        message = ""
        with (mock.patch.object(sys, "argv", ["publish.py", *args]),
              contextlib.redirect_stdout(out), contextlib.redirect_stderr(err)):
            try:
                publish.main()
            except SystemExit as error:
                self.assertNotIn(error.code, (0, None))
                message = str(error.code)
        for secret in (SECRET, KEY):
            self.assertNotIn(secret, out.getvalue() + err.getvalue() + message)
        return out.getvalue(), err.getvalue() + message

    def init(self, *args) -> str:
        out, _ = self.call("init", "--url", "https://pebble.example.org/", *args)
        return out.strip()

    def init_command(self, script: str) -> str:
        return self.init("--source", "command", "--", "/bin/sh", "-c", script)

    def content(self) -> dict:
        config = json.loads(publish.CONFIG.read_text())
        return publish.unseal(publish.unb64(config["key"]), (self.www / config["name"]).read_text())

    def names(self) -> list[str]:
        return [code["name"] for code in self.content()["codes"]]

    def published(self) -> bool:
        return self.www.exists() and any(self.www.iterdir())

    def test_init(self):
        url = self.init()
        self.assertRegex(url, r"^https://pebble\.example\.org/[0-9a-f]{32}#[A-Za-z0-9_-]{43}$")
        self.assertEqual(self.call("link")[0].strip(), url)
        self.assertEqual(stat.S_IMODE(publish.CONFIG.stat().st_mode), 0o600)
        self.assertIn("already exists", self.call("init", "--url", "https://pebble.example.org")[1])
        self.assertEqual(self.call("link")[0].strip(), url)

    def test_link_only_goes_to_a_terminal(self):
        init = ("init", "--url", "https://pebble.example.org")
        out, error = self.call(*init, terminal=False)
        self.assertEqual(out, "")
        self.assertIn("--allow-pipe", error)
        self.assertFalse(publish.CONFIG.exists())
        url = self.call(*init, "--allow-pipe", terminal=False)[0]
        before = publish.CONFIG.read_text()
        for command in ("link", "rotate"):
            out, error = self.call(command, terminal=False)
            self.assertEqual(out, "")
            self.assertIn("--allow-pipe", error)
            self.assertNotIn(json.loads(before)["key"], error)
        self.assertEqual(publish.CONFIG.read_text(), before)
        self.assertEqual(self.call("link", "--allow-pipe", terminal=False)[0], url)
        self.assertNotEqual(self.call("rotate", "--allow-pipe", terminal=False)[0], url)

    def test_config_must_be_private(self):
        url = self.init_command(f"echo '{link()}'")
        for mode in (0o640, 0o604, 0o620):
            publish.CONFIG.chmod(mode)
            for command in ("run", "link", "rotate"):
                with self.subTest(mode=oct(mode), command=command):
                    out, error = self.call(command)
                    self.assertEqual(out, "")
                    self.assertIn("chmod 600", error)
        self.assertFalse(self.published())
        publish.CONFIG.chmod(0o600)
        self.assertEqual(self.call("link")[0].strip(), url)

    def test_rotate(self):
        old_url = self.init_command(f"echo '{link()}'")
        self.call("run")
        old = json.loads(publish.CONFIG.read_text())
        out, note = self.call("rotate")
        new = json.loads(publish.CONFIG.read_text())
        self.assertRegex(out, r"^https://pebble\.example\.org/[0-9a-f]{32}#[A-Za-z0-9_-]{43}\n$")
        self.assertEqual(self.call("link")[0], out)
        self.assertNotIn(old["name"], out)
        self.assertNotIn(old["key"], out)
        self.assertNotEqual(out.strip(), old_url)
        self.assertEqual({**new, "name": 0, "key": 0}, {**old, "name": 0, "key": 0})
        self.assertEqual(stat.S_IMODE(publish.CONFIG.stat().st_mode), 0o600)
        self.assertIn("change the secrets", note)
        self.assertFalse(self.published())
        self.call("run")
        self.assertEqual([p.name for p in self.www.iterdir()], [new["name"]])
        self.assertEqual(self.names(), ["Example"])

    def test_rotate_without_a_file(self):
        self.assertIn("is missing", self.call("rotate")[1])
        url = self.init()
        out, note = self.call("rotate")
        self.assertIn("there was no file", note)
        self.assertNotEqual(out.strip(), url)

    def test_rotate_if_the_old_file_cannot_be_deleted(self):
        self.init_command("exit 1")
        old = self.www / json.loads(publish.CONFIG.read_text())["name"]
        self.www.mkdir()
        old.write_text("old")
        with mock.patch.object(Path, "unlink", side_effect=PermissionError):
            out, note = self.call("rotate")
        self.assertIn("could not delete", note)
        self.assertNotIn(old.name, out)
        self.assertEqual(self.call("link")[0], out)
        self.call("run", "--dry-run")
        self.assertTrue(old.exists())
        self.call("run")  # deletes it, although the source fails
        self.assertFalse(old.exists())
        self.assertNotIn("retired", json.loads(publish.CONFIG.read_text()))

    def test_rotate_if_the_configuration_cannot_be_written(self):
        url = self.init_command(f"echo '{link()}'")
        self.call("run")
        with mock.patch.object(publish, "write_atomic", side_effect=OSError):
            out, error = self.call("rotate")
        self.assertEqual(out, "")
        self.assertIn("the old link is still in use", error)
        self.assertEqual(self.call("link")[0].strip(), url)
        self.assertEqual(self.names(), ["Example"])

    def test_interrupted_rotation_is_completed(self):
        self.init_command(f"echo '{link()}'")
        self.call("run")
        old = json.loads(publish.CONFIG.read_text())["name"]
        with mock.patch.object(publish, "delete_retired", side_effect=KeyboardInterrupt):
            with self.assertRaises(KeyboardInterrupt):
                self.call("rotate")
        self.assertTrue((self.www / old).exists())
        self.call("run")
        new = json.loads(publish.CONFIG.read_text())["name"]
        self.assertNotEqual(new, old)
        self.assertEqual([p.name for p in self.www.iterdir()], [new])

    def test_lock_is_never_the_configuration(self):
        with mock.patch.object(publish, "CONFIG", self.dir / "config.lock"):
            self.init_command(f"echo '{link()}'")
            self.assertEqual(self.call("run")[0], "published 1 codes\n")

    def test_lock_that_cannot_be_opened(self):
        self.init_command(f"echo '{link()}'")
        (publish.CONFIG.parent / "config.json.lock").mkdir()
        self.assertIn("could not open the lock file", self.call("run")[1])

    def test_waiting_run_uses_the_new_key(self):
        self.init_command(f"echo '{link()}'")
        waiting = threading.Event()
        flock = fcntl.flock

        def signalling_flock(lock, how):
            if how == fcntl.LOCK_EX:
                waiting.set()
            flock(lock, how)

        with publish.locked_config() as config, mock.patch.object(fcntl, "flock", signalling_flock):
            thread = threading.Thread(target=self.call, args=("run",))
            thread.start()
            self.assertTrue(waiting.wait(10))
            old_name = config["name"]
            publish.save_config({**config, **publish.new_address()})
        thread.join(10)
        self.assertFalse((self.www / old_name).exists())
        self.assertEqual(self.names(), ["Example"])

    def test_init_refuses(self):
        good = ["init", "--url", "https://pebble.example.org"]
        for args in (["init", "--url", "http://pebble.example.org"],
                     ["init", "--url", "https://pebble.example.org/#x"],
                     ["init", "--url", "https://user@pebble.example.org"],
                     [*good, "--source", "command"], [*good, "--source", "command", "--"],
                     [*good, "--source", "command", "--tag", "x", "--", "cat"],
                     [*good, "--", "cat"], [*good, "--source", "other"]):
            with self.subTest(args=args):
                self.assertTrue(self.call(*args)[1])
                self.assertFalse(publish.CONFIG.exists())

    def test_without_configuration(self):
        self.assertIn("is missing", self.call("run")[1])
        publish.CONFIG.parent.mkdir()
        publish.CONFIG.touch(0o600)
        for text in ("", "[]", "{}", '{"source": "other"}'):
            publish.CONFIG.write_text(text)
            self.assertTrue(self.call("run")[1])

    def test_config_of_an_earlier_version(self):
        publish.CONFIG.parent.mkdir()
        publish.CONFIG.touch(0o600)
        publish.CONFIG.write_text(json.dumps({
            "url": "https://pebble.example.org", "name": "0" * 32, "key": KEY, "tag": "watch"}))
        self.assertIn("is from an earlier version", self.call("run")[1])
        publish.CONFIG.write_text("{}")
        self.assertIn("is damaged", self.call("run")[1])

    def test_ente_filter(self):
        self.init()
        self.export.write_text("\n".join([
            ente("Shown:a"), ente("Case:a", tags=["other", "WATCH"]), ente("Other:a", tags=["other"]),
            ente("Trash:a", trashed=True), link("Untagged:a"), link("Damaged:a", codeDisplay="{"),
            link("Null:a", codeDisplay="null"), link("Text:a", codeDisplay='{"tags":"watch"}'),
            "", "noise"]))
        self.assertEqual(self.call("run"), ("published 2 codes\n", ""))
        self.assertEqual(self.names(), ["Case", "Shown"])

    def test_other_tag(self):
        self.init("--tag", "Wrist")
        self.export.write_text(ente("A:a") + "\n" + ente("B:b", tags=["wrist"]))
        self.call("run")
        self.assertEqual(self.names(), ["B"])

    def test_command_publishes_everything(self):
        _, note = self.call("init", "--url", "https://pebble.example.org", "--source", "command",
                            "--", "cat", str(self.export))
        self.assertIn("EVERY", note)
        # Fields of Ente mean nothing here.
        self.export.write_text(f"{link('A:a')}\r\n\n{ente('B:b', tags=[], trashed=True)}\n")
        self.assertEqual(self.call("run"), ("published 2 codes\n", ""))
        self.assertEqual(self.names(), ["A", "B"])

    def test_command_runs_without_shell(self):
        self.init("--source", "command", "--", "printf", "%s", link("$(id) `id`;x|y:a"))
        self.call("run")
        self.assertEqual(self.names(), ["$(id) `id`;x|y"])

    def test_failing_sources_publish_nothing(self):
        for script in (f"echo '{link()}'; exit 3", f"echo '{link()}'; kill -9 $$", "exit 1",
                       f"echo '{link()}'; printf '\\377'", ""):
            with self.subTest(script=script):
                publish.CONFIG.unlink(missing_ok=True)
                self.init_command(script)
                self.assertIn("nothing published", self.call("run")[1])
                self.assertTrue(self.call("run", "--allow-empty")[1] or script == "")
                if script:
                    self.assertFalse(self.published())
        publish.CONFIG.unlink()
        self.init("--source", "command", "--", str(self.dir / "missing"))
        self.assertIn("could not start", self.call("run")[1])

    def test_failing_ente(self):
        self.init()
        self.assertIn("status", self.call("run")[1])  # the export does not exist
        with mock.patch.dict(os.environ, {"ENTE_BIN": str(self.dir / "missing")}):
            self.assertIn("could not start", self.call("run")[1])
        self.assertFalse(self.published())

    def test_failure_keeps_the_old_file(self):
        self.init_command(f"cat {self.export}")
        self.export.write_text(link())
        self.call("run")
        before = self.content()
        self.export.unlink()
        self.assertIn("nothing published", self.call("run")[1])
        self.assertEqual(self.content(), before)

    def test_hanging_source(self):
        # The program itself may hang, or be gone while one that it started holds the pipe.
        for number, ending in enumerate(("wait", "exit 0")):
            with self.subTest(ending):
                publish.CONFIG.unlink(missing_ok=True)
                pid = self.dir / f"pid{number}"
                self.init_command(f"echo '{link()}'; sleep 60 & echo $! > {pid}; {ending}")
                with mock.patch.object(publish, "SOURCE_TIMEOUT", 0.5):
                    start = time.monotonic()
                    self.assertIn("did not finish", self.call("run")[1])
                self.assertLess(time.monotonic() - start, 10)
                self.assertFalse(self.published())
                self.assert_ends(int(pid.read_text()))

    def assert_ends(self, pid: int):
        for _ in range(50):
            try:
                gone = Path(f"/proc/{pid}/stat").read_text().split()[2] == "Z"
            except (FileNotFoundError, ProcessLookupError):  # it may vanish at any moment
                gone = True
            if gone:
                return
            time.sleep(0.1)
        os.kill(pid, signal.SIGKILL)
        self.fail("a child process survived")

    def test_runs_do_not_overlap(self):
        self.init_command(f"echo '{link()}'")
        with publish.locked_config():
            thread = threading.Thread(target=self.call, args=("run",))
            thread.start()
            thread.join(0.5)
            self.assertTrue(thread.is_alive())
            self.assertFalse(self.published())
        thread.join(10)
        self.assertTrue(self.published())

    def test_error_output_is_not_passed_on(self):
        self.init_command(f"echo '{link()}'; echo '{SECRET}' >&2; exit 1")
        self.call("run")  # call() looks for the secret

    def test_dry_run(self):
        self.init_command(f"cat {self.export}")
        self.export.write_text(link("B:bob") + "\n" + link("A:alice"))
        self.assertEqual(self.call("run", "--dry-run"), ("A\nB\n", ""))
        self.assertFalse(self.published())

    def test_empty_list(self):
        self.init_command(f"cat {self.export}")
        self.export.write_text("")
        self.assertIn("--allow-empty", self.call("run")[1])
        self.assertFalse(self.published())
        self.call("run", "--allow-empty")
        self.assertEqual(self.content()["codes"], [])

    def test_unchanged_list_is_not_written(self):
        self.init_command(f"cat {self.export}")
        self.export.write_text(link("A:a") + "\n" + link("B:b"))
        self.call("run")
        target = next(self.www.iterdir())
        before = target.read_bytes(), target.stat().st_ino
        self.export.write_text(link("B:b") + "\n" + link("A:a") + "\n" + link("A:a"))
        self.assertEqual(self.call("run")[0], "unchanged, 2 codes\n")
        self.assertEqual((target.read_bytes(), target.stat().st_ino), before)

    def test_time_always_increases(self):
        self.init_command(f"cat {self.export}")
        stamps = []
        for number, now in enumerate((2000, 2000, 1000, 3000)):
            self.export.write_text(link(f"A{number}"))
            with mock.patch.object(publish.time, "time", return_value=now + 0.5):
                self.call("run")
            stamps.append(self.content()["ts"])
        self.assertEqual(stamps, [2000, 2001, 2002, 3000])

    def test_damaged_file_is_replaced(self):
        self.init_command(f"cat {self.export}")
        self.export.write_text(link())
        self.call("run")
        target = next(self.www.iterdir())
        for text in ("", "x", target.read_text()[:-5], "pebble-auth-sync:1:AAAA:AAAA"):
            target.write_text(text)
            self.assertEqual(self.call("run")[0], "published 1 codes\n")
            self.assertEqual(self.names(), ["Example"])

    def test_file(self):
        self.init_command(f"cat {self.export}")
        self.export.write_text(link("Zürich:a"))
        old = os.umask(0o077)
        try:
            self.call("run")
        finally:
            os.umask(old)
        target = next(self.www.iterdir())
        self.assertEqual([p.name for p in self.www.iterdir()], [target.name])
        self.assertEqual(stat.S_IMODE(target.stat().st_mode), 0o644)
        self.assertEqual(stat.S_IMODE(self.www.stat().st_mode), 0o755)
        self.assertRegex(target.read_text(), r"^totp-sync:1:[\w-]{16}:[\w-]+\n$")
        first = target.read_text()
        self.export.write_text(link("Other:a"))
        self.call("run")
        self.assertNotEqual(first.split(":")[2], target.read_text().split(":")[2])

    def test_nothing_unencrypted_on_disk(self):
        self.init_command(f"cat {self.export}")
        self.export.write_text(link())
        self.call("run")
        for path in self.dir.rglob("*"):
            if path.is_file() and path != self.export:
                self.assertNotIn(SECRET, path.read_text())
                self.assertNotIn(KEY, path.read_text())


if __name__ == "__main__":
    unittest.main()
