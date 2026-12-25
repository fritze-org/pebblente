#!/usr/bin/env python3
# /// script
# requires-python = ">=3.11"
# dependencies = ["cryptography==50.0.1"]
# ///
"""Publish tagged Ente Auth codes as an encrypted file for the Pebble watchapp.

  publish.py init --url https://pebble.example.org   create key and path, print sync link
  publish.py run                                     export, filter, encrypt, write
  publish.py run --dry-run                           show what would be published
  publish.py link                                    print the sync link again

Decrypted codes only pass through a pipe and memory; they are never written to disk.
"""
import argparse
import base64
import json
import os
import re
import secrets
import subprocess
import sys
import tempfile
import time
from pathlib import Path
from urllib.parse import parse_qs, unquote, urlsplit

from cryptography.exceptions import InvalidTag
from cryptography.hazmat.primitives.ciphers.aead import AESGCM

HEADER = "pebble-auth-sync:1"
MAX_ACCOUNTS = 100
MAX_NAME_BYTES = 31
CONFIG = Path(os.environ.get("PEBBLE_SYNC_CONFIG", "~/.config/pebble-sync/config.json")).expanduser()
WWW = Path(os.environ.get("PEBBLE_SYNC_WWW", "~/pebble-sync/www")).expanduser()


def b64(data: bytes) -> str:
    return base64.urlsafe_b64encode(data).rstrip(b"=").decode()


def unb64(text: str) -> bytes:
    return base64.urlsafe_b64decode(text + "=" * (-len(text) % 4))


def cut(text: str, limit: int) -> str:
    return text.encode()[:limit].decode(errors="ignore").strip()


def clean(text: str) -> str:
    return " ".join(text.split())


def parse(line: str) -> dict:
    """One line of `ente auth export --plaintext`. Raises ValueError if unusable."""
    uri = urlsplit(line.replace("#", "%23"))
    if uri.scheme != "otpauth":
        raise ValueError("not an otpauth:// link")
    query = {k: v[0] for k, v in parse_qs(uri.query).items()}
    label = unquote(uri.path.lstrip("/"))
    issuer = clean(query.get("issuer") or (label.split(":")[0] if ":" in label else ""))
    if issuer and label.startswith(issuer + ":"):
        user = label[len(issuer) + 1:]
    else:
        user = label.split(":", 1)[-1]
    try:
        display = json.loads(query.get("codeDisplay", "{}"))
    except json.JSONDecodeError:
        display = {}
    if not isinstance(display, dict):
        display = {}
    return {
        "type": uri.netloc.lower(),
        "issuer": issuer,
        "user": clean(user),
        "secret": re.sub(r"[\s-]", "", query.get("secret", "")).rstrip("=").upper(),
        "algorithm": query.get("algorithm", "SHA1").upper().removeprefix("ALGORITHM."),
        "digits": int(query.get("digits") or 6),
        "period": int(query.get("period") or 30),
        "tags": [str(t).lower() for t in display.get("tags") or []],
        "trashed": bool(display.get("trashed")),
    }


def problem(code: dict) -> str | None:
    """Why the watchapp could not show this code correctly."""
    if code["type"] != "totp":
        return f"{code['type']} codes are not supported by the watchapp"
    if code["algorithm"] != "SHA1":
        return f"{code['algorithm']} is not supported by the watchapp"
    if code["digits"] not in (6, 8):
        return f"{code['digits']} digits are not supported by the watchapp"
    if not 1 <= code["period"] <= 255:
        return f"period {code['period']} is not supported by the watchapp"
    if not re.fullmatch(r"[A-Z2-7]{2,256}", code["secret"]):
        return "invalid secret"
    return None


def select(export: str, tag: str) -> tuple[list[dict], list[str]]:
    """Returns (watch accounts, warnings). Warnings never contain secrets."""
    chosen, warnings, seen = [], [], set()
    for number, line in enumerate(filter(None, map(str.strip, export.splitlines())), 1):
        try:
            code = parse(line)
        except ValueError:
            warnings.append(f"entry {number}: unreadable, skipped")
            continue
        if code["trashed"] or tag.lower() not in code["tags"] or code["secret"] in seen:
            continue
        name = code["issuer"] or code["user"] or "Account"
        if reason := problem(code):
            warnings.append(f"{name}: {reason}, skipped")
            continue
        seen.add(code["secret"])
        chosen.append(code | {"name": name})
    if len(chosen) > MAX_ACCOUNTS:
        warnings.append(f"only the first {MAX_ACCOUNTS} of {len(chosen)} accounts are published")
        chosen = chosen[:MAX_ACCOUNTS]

    names = [c["name"] for c in chosen]
    accounts = []
    for code in chosen:
        name = code["name"]
        if names.count(name) > 1 and code["user"]:  # e.g. two GitHub accounts
            name = f"{cut(name, 12)}: {code['user']}"
        account = {
            "ACCOUNT_NAME": cut(name, MAX_NAME_BYTES),
            "ACCOUNT_SECRET": code["secret"],
            "ACCOUNT_PERIOD": code["period"],
            "ACCOUNT_DIGITS": code["digits"],
        }
        if code["user"] and code["user"] != code["name"]:
            account["ACCOUNT_LABEL"] = code["user"][:64]
        accounts.append(account)
    accounts.sort(key=lambda a: (a["ACCOUNT_NAME"].casefold(), a["ACCOUNT_SECRET"]))
    return accounts, warnings


def seal(key: bytes, payload: dict) -> str:
    iv = secrets.token_bytes(12)
    data = json.dumps(payload, ensure_ascii=False, separators=(",", ":")).encode()
    return f"{HEADER}:{b64(iv)}:{b64(AESGCM(key).encrypt(iv, data, HEADER.encode()))}\n"


def unseal(key: bytes, text: str) -> dict:
    iv, data = text.strip().removeprefix(HEADER + ":").split(":")
    return json.loads(AESGCM(key).decrypt(unb64(iv), unb64(data), HEADER.encode()))


def write_atomic(path: Path, text: str, mode: int) -> None:
    fd, temp = tempfile.mkstemp(dir=path.parent, prefix=".tmp-")
    try:
        with os.fdopen(fd, "w") as handle:
            handle.write(text)
        os.chmod(temp, mode)
        os.replace(temp, path)
    except BaseException:
        Path(temp).unlink(missing_ok=True)
        raise


def load_config() -> dict:
    try:
        return json.loads(CONFIG.read_text())
    except FileNotFoundError:
        sys.exit(f"{CONFIG} is missing; run `publish.py init --url https://...` first")


def sync_link(config: dict) -> str:
    return f"{config['url']}/{config['name']}#{config['key']}"


def init(args) -> None:
    url = args.url.rstrip("/")
    if not re.fullmatch(r"https://[A-Za-z0-9.\-]+(:\d+)?(/[A-Za-z0-9._~-]+)*", url):
        sys.exit("--url must be a plain https:// address")
    if CONFIG.exists():
        sys.exit(f"{CONFIG} already exists; delete it to create a new key and link")
    CONFIG.parent.mkdir(parents=True, exist_ok=True, mode=0o700)
    config = {"url": url, "name": secrets.token_hex(16), "key": b64(secrets.token_bytes(32)),
              "tag": args.tag}
    write_atomic(CONFIG, json.dumps(config, indent=2) + "\n", 0o600)
    print(sync_link(config))


def run(args) -> None:
    config = load_config()
    command = [os.environ.get("ENTE_BIN", "ente"), "auth", "export", "--plaintext",
               "--output", "-", "--no-input"]
    try:
        result = subprocess.run(command, stdout=subprocess.PIPE, text=True, timeout=120)
    except (OSError, subprocess.TimeoutExpired) as error:
        sys.exit(f"could not run the Ente CLI: {type(error).__name__}")
    if result.returncode:
        sys.exit(f"ente exited with status {result.returncode}; nothing published")
    accounts, warnings = select(result.stdout, config["tag"])
    for warning in warnings:
        print(f"warning: {warning}", file=sys.stderr)
    if args.dry_run:
        for account in accounts:
            print(account["ACCOUNT_NAME"])
        return
    if not accounts and not args.allow_empty:
        sys.exit(f"no usable codes tagged '{config['tag']}'; nothing published "
                 "(use --allow-empty to clear the watch)")

    key, target = unb64(config["key"]), WWW / config["name"]
    previous = 0
    if target.exists():
        try:
            old = unseal(key, target.read_text())
            if old["accounts"] == accounts:
                print(f"unchanged, {len(accounts)} accounts")
                return
            previous = old["ts"]
        except (InvalidTag, ValueError, KeyError):
            pass
    WWW.mkdir(parents=True, exist_ok=True)
    WWW.chmod(0o755)  # the web server's user must get in, whatever the umask
    stamp = max(int(time.time()), previous + 1)
    write_atomic(target, seal(key, {"ts": stamp, "accounts": accounts}), 0o644)
    print(f"published {len(accounts)} accounts")


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__,
                                     formatter_class=argparse.RawDescriptionHelpFormatter)
    commands = parser.add_subparsers(required=True)
    p = commands.add_parser("init")
    p.add_argument("--url", required=True)
    p.add_argument("--tag", default="watch")
    p.set_defaults(func=init)
    p = commands.add_parser("run")
    p.add_argument("--dry-run", action="store_true")
    p.add_argument("--allow-empty", action="store_true")
    p.set_defaults(func=run)
    p = commands.add_parser("link")
    p.set_defaults(func=lambda _: print(sync_link(load_config())))
    args = parser.parse_args()
    args.func(args)


if __name__ == "__main__":
    main()
