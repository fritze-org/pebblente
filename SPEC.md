# Specification

TOTP codes from an authenticator on a Pebble watch, kept in sync automatically.

    source -> publish.py (user's server, timer) -> encrypted file -> watchapp

The first supported source is Ente Auth, through its CLI. Only the source knows about Ente: the file format,
the phone code and the watch code must not mention or assume it. Anyone can write another source, or
another publisher that produces the same file.

This document is the brief for building the watchapp from scratch. "Must" is a requirement;
"suggested" may be changed for a good reason, which belongs in the commit message.

## 1. Provenance rules: read these first

An earlier prototype was a fork of an app without a named license, and it contained code copied from
other projects without their notices. It has been dropped. This implementation must be independent, so
that it can be licensed as a whole.

Do not open, search for, clone or quote these, or any fork of them:

- `michi1996/pebble-authenticator`, `Neal/pebble-authenticator`, or other Pebble authenticator apps
- `Cathedrow/Cryptosuite` (SHA-1)
- `google/google-authenticator-libpam` (Base32, HMAC, SHA-1)
- SJCL, the Stanford JavaScript Crypto Library (AES, GCM)
- the sample code in Wikipedia's "Rijndael S-box" article, or other sample code for these algorithms

Do not ask the owner for the prototype. Do not reproduce any of the above from memory either: for
well-known algorithms the first version that comes to mind is often somebody's published code. Work from
the text and formulas of the standards, and choose your own structure and names.

| Algorithm | Source to work from |
| --- | --- |
| SHA-1 | FIPS 180-4 (not the C code in RFC 3174) |
| HMAC | RFC 2104, vectors in RFC 2202 |
| HOTP, TOTP | RFC 4226 and RFC 6238: text and vectors, not the reference code |
| AES-256 | FIPS 197 |
| GCM | NIST SP 800-38D |

A maintained library with a clear permissive license is also fine, if it is small enough and its notice
is shipped. Record the origin of all third-party material in `NOTICE`, icons and fonts included.
Draw the icons yourself and use only the system fonts.

After the code is written, a separate reviewer compares it with the projects above. Do not do that
comparison yourself, because it means reading them.

## 2. Decisions already made by the owner

- The published file is the only source of codes for the app. No manual entry, import, renaming, reordering or backup on the phone.
- License: BSD-3-Clause, copyright "fritze-org" (the existing `LICENSE`).
- Commits use a GitHub noreply address.
- The app is meant for the Pebble appstore, as well as sideloading.
- This specification and `server/` may be public. Before pushing watchapp code while the repository is public, ask the
  owner.
- The owner tests on the watch. Give them a `.pbw`, installation steps and a short list of things to check.

Each of these needs the owner's explicit yes, every time: making the repository public, submitting or
updating anything in an appstore (see section 9: there is no review step), and posting to other projects.

## 3. What is in the repository

`server/` was written for this project and is kept. It still speaks the prototype's wire format; section 4
lists the changes. `server/tests/fake_ente.sh` stands in for the Ente CLI. The watchapp does not exist yet.

Suggested layout: `watchapp/src/c/`, `watchapp/src/pkjs/`, `watchapp/tests/`, `server/`, `docs/`.

## 4. Server: `publish.py`

Keep: the `init`, `run`, `run --dry-run`, `run --allow-empty` and `link` commands, the tag filter
(default tag `watch`, ignoring case), skipping of trashed codes, warnings that never contain secrets, atomic
writes, and no rewrite when nothing changed.

**Sources.** Separate getting the codes from filtering, sealing and publishing them. A source returns
`otpauth://` links, one per line. `init --source` selects it and the configuration stores it.

- `ente` (default): runs the Ente CLI. The tag filter and the trash marker come from Ente's `codeDisplay` field
  and belong to this source only.
- `command`: runs a program chosen by the user, stored as a list of arguments and started without a shell, and
  reads its standard output. Everything it prints is published, since links from elsewhere carry no tags;
  `init` must say so.

For every source, a non-zero exit status or a timeout publishes nothing. That is why there is no mode that reads
standard input: a pipe hides the failure of the program before it, and a cut-off list would remove codes from the
watch. Do not build in or advertise other authenticators until somebody has tried them.

Change to this wire format. It is new, so no compatibility with the old one is needed.

    totp-sync:1:<base64url iv>:<base64url ciphertext and tag>

- AES-256-GCM, random 96-bit IV, 128-bit tag, additional data `totp-sync:1` in ASCII.
- base64url has no padding. One trailing newline is allowed.
- Sync link: `https://host/path#<base64url 256-bit key>`.
- Plaintext: UTF-8 JSON.

```json
{"ts": 1790000000, "codes": [
  {"name": "Example", "user": "alice", "key": "<base64url HMAC key>", "digits": 6, "period": 30}
]}
```

| Field | Rule |
| --- | --- |
| `ts` | Unix time of publishing, strictly greater than in the previous file |
| `name` | issuer, else user, else `Account`; 1 to 48 bytes of UTF-8, cut at a character boundary |
| `user` | account name, 0 to 48 bytes, cut the same way; leave it empty if equal to `name` |
| `key` | the decoded secret, 1 to 64 bytes; a longer key is replaced by its SHA-1 digest (RFC 2104) |
| `digits` | 6 or 8 |
| `period` | 1 to 255 seconds |

Decoding the secret on the server means neither phone nor watch needs Base32 code. Use Python's
standard library. An invalid secret is skipped with a warning.

- Skip with a warning: anything but TOTP, algorithms other than SHA-1, other digits or periods.
- Sort by name ignoring case, then user, then key. Remove exact duplicates.
- At most 100 codes; warn about the rest.
- Two codes with the same name are told apart by `user`, which the watch displays.

Describe the format in `docs/format.md`, with a test vector, so that others can write a publisher.

## 5. Phone: PebbleKit JS

ES5 only. The one runtime dependency is `@rebble/clay`, pinned to exactly `1.1.0` (MIT), with a committed
lock file.

**Permissions.** SDK 4.44 defaults to manifest version 2, where phone JavaScript cannot make network requests
unless `package.json` declares it. Every user has a different host, so declare
`"usesPermissions": ["Internet"]` without a domain list; pebble-tool treats that as all domains. Do not
fall back to `"manifestVersion": 1`. The tool also has a `LocalNetwork` permission for private addresses and
names such as `.local`. Find out whether a sync host inside a home network needs it, and tell the
owner before adding it.

**Settings page.** Plain Clay components, with no custom page code unless something cannot work without it:

- sync link (text), with help text saying where it comes from and that it is as sensitive as a password
- inactivity timeout: off (default), 30 s, 1, 2 or 5 minutes
- wrap around at the ends of the list: on or off (default off)
- a short text: what is stored where, that clearing the link removes the codes from the watch, a statement
  that the app is not affiliated with Ente or Pebble, and the third-party notices

Handle Clay's events yourself, so that the sync link is never sent to the watch.

**Sync.** On every app start and after the settings are saved:

1. No link: do nothing, except as described under "Clearing the link".
2. Check the link: `https` only, with a 43-character key. Request the part before `#` only. Time out after 15 s.
3. Check the format, authenticate, decrypt, and validate every field against section 4. One bad field
   rejects the whole file.
4. Reject a file whose `ts` is lower than that of the last accepted file for the same link.
5. Keep the accepted file in `localStorage` in its encrypted form, with its `ts`. Do not store the
   decrypted list.
6. Send the list to the watch if the watch does not have this revision (section 6).

If the link changes while a request is running, discard the answer.

**Clearing the link** is a deliberate act: forget the cached file and send an empty list to the watch.
An invalid link is an error, not a cleared link.

**Errors.** Any failure leaves the watch's codes as they are. At app start, only log it. After saving the
settings, also show a notification on the watch that tells the user what to do. Never log or show the
link, the key, a secret or a code.

## 6. Between phone and watch

Suggested protocol. The revision is the first 8 bytes of the accepted file's GCM tag; for an empty list
after clearing the link it is 8 zero bytes.

| Message | Direction | Content |
| --- | --- | --- |
| `HELLO` | phone to watch | sent when the JavaScript is ready |
| `STATE` | watch to phone | revision stored on the watch, or none |
| `PREFS` | phone to watch | timeout, wrap around |
| `BEGIN` | phone to watch | revision, number of codes, total size |
| `CODE` | phone to watch | index and one packed record |
| `END` | phone to watch | |
| `RESULT` | watch to phone | stored, too large, or failed |

- The watch must not send before the phone has said `HELLO`: earlier messages can be lost.
- Send the next message only after the previous one was acknowledged. Retry a few times, then stop; the next
  app start compares revisions and repairs it. This also covers a reinstalled watchapp.
- Size the inbox for the largest record, and check that it fits every target platform.
- The watch checks lengths, indexes, counts and the revision, and ignores a transfer that is incomplete or
  out of order.

## 7. Watch: C

**Codes.** HMAC-SHA-1 and RFC 6238, using UTC time. Keep these files free of `pebble.h`, so that they can be
compiled and tested on a computer.

**Storage.** One value holds at most 256 bytes. The total is 4 kB on aplite, basalt, chalk and diorite, and
1 MB on emery, flint and gabbro; read it with `persist_get_max_size()`.

- Store a format version.
- If a list is too large, refuse all of it before writing anything, keep the old list and answer "too large".
- 4 kB cannot hold the old and new list together, so writing can be interrupted halfway. Mark the storage
  as invalid before the first write and as valid, with the revision, after the last one. If it is invalid at
  start, show "Sync needed" and report no revision. Never show codes from a half-written list.

**Interface.** The main target is emery (Pebble Time 2, 200x228, color, touch). It must also be usable on
the 144x168 and the round displays, in color and in black and white.

- One scrolling list. The focused row is larger and shows name, user, the code split into two groups, and the
  time left. Other rows show only the name, so that no other codes are visible.
- Up and Down move the focus, with key repeat. Touch scrolling where the SDK offers it.
- The time left must be readable without color.
- Remember the focused code between starts, by code and not by position.
- Open immediately from storage, without waiting for the phone. Work without a phone.
- A list that arrives while the app is open replaces the old one without a restart.
- With the timeout on, leave the app after that time without a button press or touch.
- Texts for: no link yet (point to the settings on the phone and to the setup guide), empty list,
  sync needed, list too large.

Target platforms: aplite, basalt, chalk, diorite, emery, flint, gabbro. If one cannot be supported
sensibly, tell the owner instead of quietly dropping it. aplite is the tightest, with 24 kB for app and heap.

**Identity.** UUID `eb439ad6-e1e7-408c-8126-b981bb0a103d`; keep it. Version `1.0.0`; the platform's
documentation asks for `major.minor.0`, with a new version for each store release. The working display name is
"Pebblente" (section 11); keep it in as few places as possible.

## 8. Invariants and threat model

- Decrypted codes never reach the server's disk, logs or error messages. `--dry-run` prints names only.
- The key is only in the URL fragment and is never part of a request.
- Hosts, links, exports and keys of real people never enter the repository, its tests, its logs or its
  screenshots. Use `pebble.example.org` and made-up secrets. Do not ask the owner for real ones.

Say this plainly in `README.md` and `SECURITY.md`:

- The web server, and anyone who fetches the file, sees ciphertext, its size and when it changes.
- Whoever has the sync link can read every published secret.
- The server account that runs the publisher can read everything its source can. With Ente that is all codes, not
  only the tagged ones.
- The phone holds the link and the encrypted file, which together reveal the secrets. The watch holds the
  secrets unencrypted.

## 9. Appstore

From the documentation at developer.repebble.com, read on 2026-12-25. Check it again before a submission.

- **Submitted apps go live at once. There is no review.** `pebble publish` creates new apps as publicly
  listed. Prepare everything, then stop and ask the owner.
- Needed: name, description, category (Tools & Utilities) and the `.pbw`, at most 4.4 MB. `pebble publish`
  also needs at least one screenshot for a new app.
- Screenshots, up to 5 per platform, exact size, no watch frame: 144x168 (aplite, basalt, diorite, flint),
  180x180 (chalk), 200x228 (emery), 260x260 (gabbro). Use made-up accounts.
- Icons 80x80 and 144x144, and a 25x25 menu icon in the app.
- The policies forbid suggesting that another company authorized the app, and names or icons that are
  confusingly similar to existing products. Do not use Ente's or Pebble's logos.
- The description must say in its first lines that the user needs an own server running the
  publisher, which sources are supported, and that the app is unofficial.
- Read the SDK license and the distribution agreement, and tell the owner about anything that conflicts with
  BSD-3-Clause or with an app like this one. Nobody has reviewed them yet.
- The built app contains Clay, so its MIT notice must be shipped with the app, not only in the repository.

## 10. Tests and delivery

Tests that must run in CI on every push and pull request:

- C code compiled on the computer: SHA-1, HMAC and TOTP vectors, 6 and 8 digits, keys of 1, 20, 63 and 64
  bytes, times beyond 2038.
- Phone crypto against Node's `crypto`: payload lengths 0 to 300, and a changed bit in IV, data, tag and header.
- `publish.py`: both sources, including failing and hanging programs, parsing, filtering, limits, names in UTF-8, long and invalid secrets, unchanged lists.
- End to end, with the real `publish.py`, the fake CLI and the real phone code, and the Pebble APIs stubbed:
  first sync, no change, add, remove, older file, tampering, HTTP errors, timeout, bad link, link changed
  during a request, cleared link, lost messages, reinstalled watchapp.
- `pebble build` for all platforms, with the `.pbw` as artifact. Pin actions to commit SHAs and pin tool
  versions. Use `permissions: contents: read`.

Also needed: `README.md` with the full server setup, `NOTICE`, `SECURITY.md` with a private way to report
problems, a root `.gitignore`, and a secret scan over the whole history that allows test values by exact value.

Call something tested only if it was run, and list what was not.

### State of the environment, 2026-12-25

- `uv tool install pebble-tool` and `pebble sdk install latest` worked in a Claude Code cloud session:
  pebble-tool 5.5.1, SDK 4.44. An empty C project created by `pebble new-project` built for all seven platforms.
- **The emulator has not worked yet.** `pebble install --emulator emery` ended with
  `[Errno 111] Connection refused`, also while the QEMU process was running. The cause is unknown. Its child
  processes keep pipes open, so send its output to a file, and use `timeout`.
- The Ente CLI commands `account login --app auth`, `auth export --plaintext --output -` and the use of
  `ENTE_CLI_HOME` and `ENTE_CLI_VAULT_KEY` match Ente's documentation. They were not run. The documentation
  confirms that exports include codes in the trash. The command line is the new Ente CLI, not the
  deprecated one written in Go.
- The kept server files were not run in this repository yet. The nginx container and the systemd units have
  never been started.
- Never tried at all: a real watch, a real phone, a real Ente account.

### Order of work

1. Check whether the repository is public. If it is, ask the owner before pushing watchapp code.
2. Watchapp skeleton with the permission, `pebble build`, and the emulator.
3. Crypto on both sides, with tests.
4. Server changes with both sources, phone sync, protocol, storage.
5. Interface, then settings page, on all display shapes.
6. CI, documentation, store material.
7. Show the owner the result and everything that is still untested.

## 11. Open questions for the owner

1. The display name. "Pebblente" is the working name. It joins two product names, so there is some risk of a
   complaint under the store policy above, and it suggests that the app only works with Ente. The description must say "unofficial" either way. Confirm the name
   before the first submission; the UUID identifies the app, so a later change is possible.
2. How users should report security problems privately.
