#!/usr/bin/env python3
# /// script
# requires-python = ">=3.11"
# dependencies = ["cryptography==50.0.1"]
# ///
"""Publish TOTP secrets as an encrypted file for the Pebble watchapp TOTP Sync.

  publish.py init --url https://pebble.example.org   create key and path, print the sync link
  publish.py run                                     get the codes, encrypt, write
  publish.py run --dry-run                           show the names that would be published
  publish.py link                                    print the sync link again
  publish.py rotate                                  replace key and path, print the new sync link

The codes come from a source, which `init` selects:

  --source ente      (default) codes from Ente Auth with the tag given by --tag, through its CLI
  --source command -- PROGRAM ARGUMENT...
                     the otpauth:// links that a program prints, one per line. All of them are
                     published: put only those codes into its output that belong on the watch.

Secrets only pass through a pipe and memory; they are never written to disk unencrypted.
"""
import argparse
import base64
import binascii
import contextlib
import fcntl
import hashlib
import json
import os
import re
import secrets
import signal
import stat
import subprocess
import sys
import tempfile
import time
import unicodedata
from pathlib import Path
from urllib.parse import parse_qs, unquote, urlsplit

from cryptography.exceptions import InvalidTag
from cryptography.hazmat.primitives.ciphers.aead import AESGCM

HEADER = "totp-sync:1"  # see docs/format.md
MAX_CODES = 100
MAX_TEXT_BYTES = 48
MAX_KEY_BYTES = 64
CONFIG = Path(os.environ.get("PEBBLE_SYNC_CONFIG", "~/.config/pebble-sync/config.json")).expanduser()
WWW = Path(os.environ.get("PEBBLE_SYNC_WWW", "~/pebble-sync/www")).expanduser()
SOURCE_TIMEOUT = float(os.environ.get("PEBBLE_SYNC_TIMEOUT", "120"))


class SourceError(Exception):
    """The source gave no reliable list, so nothing may be published."""


# --- sources: each one takes the configuration and returns a list of otpauth:// links ---


def output_of(command: list[str]) -> str:
    """Runs a program without a shell. A failure of any kind raises SourceError."""
    # Its error output is discarded because it might contain secrets, and ours ends up in a log.
    try:
        process = subprocess.Popen(command, stdin=subprocess.DEVNULL, stdout=subprocess.PIPE,
                                   stderr=subprocess.DEVNULL, start_new_session=True)
    except (OSError, ValueError) as error:
        raise SourceError(f"could not start {command[0]}: {type(error).__name__}") from None
    try:
        output, _ = process.communicate(timeout=SOURCE_TIMEOUT)
    except BaseException as error:
        try:  # including the programs it started, which may be the only ones left
            os.killpg(process.pid, signal.SIGKILL)
        except ProcessLookupError:
            pass
        process.stdout.close()
        process.wait()
        if not isinstance(error, subprocess.TimeoutExpired):
            raise
        raise SourceError(f"{command[0]} did not finish within {SOURCE_TIMEOUT:g} seconds") from None
    if process.returncode:
        raise SourceError(f"{command[0]} exited with status {process.returncode}; "
                          "run it by hand to see why")
    try:
        return output.decode()
    except UnicodeDecodeError:
        raise SourceError(f"the output of {command[0]} is not UTF-8") from None


def links_in(output: str) -> list[str]:
    return [line for line in map(str.strip, output.split("\n")) if line]


def query_of(link: str) -> dict[str, str]:
    """The parameters of an otpauth:// link. Raises ValueError if it is unreadable."""
    # Some programs do not escape "#" in names; there are no real fragments in these links.
    query = urlsplit(link.replace("#", "%23")).query
    return {name: values[0] for name, values in parse_qs(query).items()}


def ente_source(config: dict) -> list[str]:
    """The export of the Ente CLI. Tags and the trash are in Ente's own field codeDisplay."""
    def is_wanted(link: str) -> bool:
        try:
            display = json.loads(query_of(link).get("codeDisplay", "{}"))
        except ValueError:
            return False
        if not isinstance(display, dict) or display.get("trashed"):
            return False
        tags = display.get("tags")
        return isinstance(tags, list) and config["tag"].casefold() in (
            str(tag).casefold() for tag in tags)

    output = output_of([os.environ.get("ENTE_BIN", "ente"), "auth", "export", "--plaintext",
                        "--output", "-", "--no-input"])
    return [link for link in links_in(output) if is_wanted(link)]


def command_source(config: dict) -> list[str]:
    return links_in(output_of(config["command"]))


SOURCES = {"ente": ente_source, "command": command_source}


# --- from links to codes ---


def b64(data: bytes) -> str:
    return base64.urlsafe_b64encode(data).rstrip(b"=").decode()


def unb64(text: str) -> bytes:
    return base64.urlsafe_b64decode(text + "=" * (-len(text) % 4))


def clean(text: str) -> str:
    """One line without control characters and without surrounding space."""
    text = "".join(" " if unicodedata.category(c) in ("Cc", "Zl", "Zp") else c for c in text)
    return " ".join(text.split())


def cut(text: str) -> str:
    return text.encode(errors="ignore")[:MAX_TEXT_BYTES].decode(errors="ignore").strip()


def decode_secret(text: str) -> bytes:
    """Base32, with or without padding, spaces and dashes. Raises ValueError."""
    text = re.sub(r"[\s-]", "", text).rstrip("=").upper()
    try:
        key = base64.b32decode(text + "=" * (-len(text) % 8))
    except (binascii.Error, ValueError):
        key = b""
    if not key:
        raise ValueError("invalid secret")
    return hashlib.sha1(key).digest() if len(key) > MAX_KEY_BYTES else key


def whole_number(text: str) -> int | None:
    return int(text) if re.fullmatch(r"[0-9]{1,9}", text) else None


def read_code(link: str) -> tuple[str, dict | None, str | None]:
    """Returns (name, code, None), or (name, None, reason) if the app cannot show this code.

    Neither names nor reasons contain a secret. Raises ValueError if the link is unreadable."""
    uri = urlsplit(link.replace("#", "%23"))
    if uri.scheme != "otpauth":
        raise ValueError
    query = query_of(link)
    label = unquote(uri.path.lstrip("/"))
    prefix, colon, rest = label.partition(":")
    issuer = clean(query.get("issuer", "")) or (clean(prefix) if colon else "")
    if issuer and label.startswith(issuer + ":"):  # the issuer itself may contain a colon
        user = clean(label[len(issuer) + 1:])
    else:
        user = clean(rest if colon else label)
    name = cut(issuer) or cut(user) or "Account"
    user = cut(user)

    kind = uri.netloc.lower()
    algorithm = clean(query.get("algorithm", "SHA1")).upper().removeprefix("ALGORITHM.")
    digits = whole_number(query.get("digits", "6"))
    period = whole_number(query.get("period", "30"))
    reason = None
    if kind != "totp":
        reason = "only TOTP codes are supported"
    elif algorithm.replace("-", "") != "SHA1":
        reason = "only the algorithm SHA-1 is supported"
    elif digits not in (6, 8):
        reason = "only 6 or 8 digits are supported"
    elif period is None or not 1 <= period <= 255:
        reason = "only periods from 1 to 255 seconds are supported"
    else:
        try:
            key = decode_secret(query.get("secret", ""))
        except ValueError as error:
            reason = str(error)
    if reason:
        return name, None, reason
    return name, {"name": name, "user": "" if user == name else user, "key": b64(key),
                  "digits": digits, "period": period}, None


def read_codes(links: list[str]) -> tuple[list[dict], list[str]]:
    """Returns (codes, warnings). Warnings never contain secrets."""
    codes, warnings = [], []
    for number, link in enumerate(links, 1):
        try:
            name, code, reason = read_code(link)
        except ValueError:
            warnings.append(f"entry {number} is not a readable otpauth:// link, skipped")
            continue
        if reason:
            warnings.append(f"{name}: {reason}, skipped")
        elif code not in codes:
            codes.append(code)
    codes.sort(key=lambda code: (code["name"].casefold(), code["user"], code["key"],
                                 code["digits"], code["period"], code["name"]))
    if len(codes) > MAX_CODES:
        warnings.append(f"only the first {MAX_CODES} of {len(codes)} codes are published")
    return codes[:MAX_CODES], warnings


# --- the published file ---


def seal(key: bytes, content: dict) -> str:
    iv = secrets.token_bytes(12)
    data = json.dumps(content, ensure_ascii=False, separators=(",", ":")).encode()
    return f"{HEADER}:{b64(iv)}:{b64(AESGCM(key).encrypt(iv, data, HEADER.encode()))}\n"


def unseal(key: bytes, text: str) -> dict:
    """Raises InvalidTag or ValueError if this is not a file made with this key."""
    head, version, iv, data = text.strip().split(":")
    if f"{head}:{version}" != HEADER:
        raise ValueError
    return json.loads(AESGCM(key).decrypt(unb64(iv), unb64(data), HEADER.encode()))


def write_atomic(path: Path, text: str, mode: int) -> None:
    fd, temp = tempfile.mkstemp(dir=path.parent, prefix=".tmp-")
    try:
        with os.fdopen(fd, "w") as handle:
            handle.write(text)
            handle.flush()
            os.fsync(handle.fileno())
        os.chmod(temp, mode)
        os.replace(temp, path)
    except BaseException:
        Path(temp).unlink(missing_ok=True)
        raise


# --- commands ---


def load_config() -> dict:
    try:
        with CONFIG.open() as handle:
            if stat.S_IMODE(os.fstat(handle.fileno()).st_mode) & 0o077:
                sys.exit(f"{CONFIG} contains the key, but other users have access to it; run "
                         f"`chmod 600 {CONFIG}`, and `publish.py rotate` if somebody may have read it")
            config = json.loads(handle.read())
        if "source" not in config and "key" in config:
            sys.exit(f"{CONFIG} is from an earlier version, whose files the app cannot read; delete it "
                     f"and the old file in {WWW}, run `publish.py init` again and use the new link")
        if config["source"] not in SOURCES:
            sys.exit(f"{CONFIG}: unknown source")
        return config
    except FileNotFoundError:
        sys.exit(f"{CONFIG} is missing; run `publish.py init --url https://...` first")
    except (ValueError, KeyError, TypeError):
        sys.exit(f"{CONFIG} is damaged")


def save_config(config: dict) -> None:
    write_atomic(CONFIG, json.dumps(config, indent=2) + "\n", 0o600)


def new_address() -> dict:
    """The secret parts of a sync link."""
    return {"name": secrets.token_hex(16), "key": b64(secrets.token_bytes(32))}


@contextlib.contextmanager
def locked_config():
    """The configuration, which stays valid for the duration: only one run or rotation at a time."""
    load_config()  # complains if there is none
    # Not the configuration itself, because a rotation replaces that file.
    path = CONFIG.with_name(CONFIG.name + ".lock")
    try:
        lock = path.open("w")
    except OSError as error:
        sys.exit(f"could not open the lock file {path}: {type(error).__name__}")
    with lock:
        try:
            fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except BlockingIOError:
            print("waiting for another run to finish", file=sys.stderr)
            fcntl.flock(lock, fcntl.LOCK_EX)
        yield load_config()  # again: the key may have changed in the meantime


def delete_retired(config: dict) -> None:
    """Deletes the files of replaced links. The configuration lists them until that has worked."""
    if not config.get("retired"):
        return
    try:
        for name in config["retired"]:
            (WWW / name).unlink(missing_ok=True)
        del config["retired"]
        save_config(config)
    except OSError as error:
        print(f"warning: could not delete the files of old links in {WWW}: {type(error).__name__}; "
              "the next run tries again", file=sys.stderr)


def check_output(args) -> None:
    """To be called before anything is changed: a link must not be lost because it cannot be shown."""
    if not args.allow_pipe and not sys.stdout.isatty():
        sys.exit("the sync link is as sensitive as a password and the output is not a terminal; "
                 "use --allow-pipe if it cannot end up in a log or a readable file")


def print_link(config: dict) -> None:
    print("The sync link is as sensitive as a password. Do not send it by chat or email, and do not "
          "open it in a browser:", file=sys.stderr)
    print(f"{config['url']}/{config['name']}#{config['key']}")


def init(args) -> None:
    url = args.url.rstrip("/")
    if not re.fullmatch(r"https://[A-Za-z0-9.\-]+(:\d+)?(/[A-Za-z0-9._~-]+)*", url):
        sys.exit("--url must be a plain https:// address")
    config = {"url": url, **new_address(), "source": args.source}
    command = args.command[1:] if args.command[:1] == ["--"] else args.command
    if args.source == "ente":
        if command:
            sys.exit("a program is only possible with --source command")
        config["tag"] = "watch" if args.tag is None else args.tag
        note = f"Codes with the tag '{config['tag']}' in Ente Auth will be published."
    else:
        if not command:
            sys.exit("--source command needs a program: init --url ... --source command -- PROGRAM")
        if args.tag is not None:
            sys.exit("--tag only works with --source ente")
        config["command"] = command
        note = f"EVERY code that {command[0]} prints will be published. There is no filter."
    if CONFIG.exists():
        sys.exit(f"{CONFIG} already exists; use `publish.py rotate` to create a new key and link")
    check_output(args)
    CONFIG.parent.mkdir(parents=True, exist_ok=True, mode=0o700)
    save_config(config)
    print(note, file=sys.stderr)
    print_link(config)


def link(args) -> None:
    config = load_config()
    check_output(args)
    print_link(config)


def rotate(args) -> None:
    check_output(args)
    with locked_config() as config:
        old = WWW / config["name"]
        if not old.exists():
            print(f"warning: there was no file {old}; if it is published from elsewhere, delete it there",
                  file=sys.stderr)
        config["retired"] = [*config.get("retired", []), config["name"]]
        config.update(new_address())
        try:  # before the deletion: from here on, no run can publish under the old link
            save_config(config)
        except OSError as error:
            sys.exit(f"could not write {CONFIG}: {type(error).__name__}; the old link is still in use")
        delete_retired(config)
    print("If the old link leaked, also change the secrets at the services: whoever has it may have "
          "copied them.\nThen use `publish.py run` and save the new link in the settings on the phone.",
          file=sys.stderr)
    print_link(config)


def run(args) -> None:
    with locked_config() as config:
        publish(config, args)


def publish(config: dict, args) -> None:
    if not args.dry_run:
        delete_retired(config)
    try:
        links = SOURCES[config["source"]](config)
    except SourceError as error:
        sys.exit(f"{error}; nothing published")
    codes, warnings = read_codes(links)
    for warning in warnings:
        print(f"warning: {warning}", file=sys.stderr)
    if args.dry_run:
        for code in codes:
            print(code["name"])
        return
    if not codes and not args.allow_empty:
        sys.exit("no usable codes; nothing published (use --allow-empty to clear the watch)")

    key, target = unb64(config["key"]), WWW / config["name"]
    previous = 0
    try:
        old = unseal(key, target.read_text())
        if old["codes"] == codes:
            print(f"unchanged, {len(codes)} codes")
            return
        previous = old["ts"]
    except (FileNotFoundError, InvalidTag, ValueError, KeyError):
        pass
    WWW.mkdir(parents=True, exist_ok=True)
    WWW.chmod(0o755)  # the web server's user must get in, whatever the umask
    stamp = max(int(time.time()), previous + 1)
    write_atomic(target, seal(key, {"ts": stamp, "codes": codes}), 0o644)
    print(f"published {len(codes)} codes")


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__,
                                     formatter_class=argparse.RawDescriptionHelpFormatter)
    commands = parser.add_subparsers(required=True)
    shows_link = argparse.ArgumentParser(add_help=False)
    shows_link.add_argument("--allow-pipe", action="store_true",
                            help="print the sync link even if the output is not a terminal")
    p = commands.add_parser("init", parents=[shows_link],
                            help="create the key and the path, print the sync link")
    p.add_argument("--url", required=True, help="address under which the web server is reachable")
    p.add_argument("--source", choices=SOURCES, default="ente")
    p.add_argument("--tag", help="for --source ente: publish codes with this tag (default: watch)")
    p.add_argument("command", nargs=argparse.REMAINDER, metavar="-- PROGRAM ARGUMENT...",
                   help="for --source command: EVERY code that this program prints is published")
    p.set_defaults(func=init)
    p = commands.add_parser("run", help="publish the codes")
    p.add_argument("--dry-run", action="store_true", help="only print names")
    p.add_argument("--allow-empty", action="store_true", help="also publish an empty list")
    p.set_defaults(func=run)
    p = commands.add_parser("link", parents=[shows_link], help="print the sync link again")
    p.set_defaults(func=link)
    p = commands.add_parser("rotate", parents=[shows_link],
                            help="replace the key and the path, delete the old file, print the new sync link")
    p.set_defaults(func=rotate)
    args = parser.parse_args()
    args.func(args)


if __name__ == "__main__":
    main()
