# TOTP Sync for Pebble

An authenticator for Pebble watches: it shows your 2FA codes (TOTP) on the wrist, also without the
phone, and keeps the list up to date by itself.

**You need your own server**, which runs a small publisher. This is an unofficial project. It is not
affiliated with, or approved by, Ente or Pebble.

    source -> publish.py (your server, timer) -> encrypted file -> phone -> watch

The publisher can take the codes from:

- **Ente Auth**, through the Ente CLI: the codes that have the tag `watch`
- **any program** that you choose and that prints `otpauth://` links

The app supports TOTP with SHA-1, 6 or 8 digits and periods up to 255 seconds, which is what nearly
all services use. It runs on all Pebble models. The list in the source is the only one: there is no
way to add or change codes on the phone or the watch.

![Emery](store/screenshots/emery_1.png) ![Gabbro](store/screenshots/gabbro_1.png) ![Basalt](store/screenshots/basalt_1.png)

## Who can see what

Decide with this whether the app is for you:

- The web server, and anyone who fetches the file, sees ciphertext, its size and when it changes.
- Whoever has the sync link can read every published secret. Treat it like a password.
- The server account that runs the publisher can read everything its source can. With Ente that is
  **all** codes, not only the tagged ones.
- The phone holds the link and the encrypted file, which together reveal the secrets. The watch holds
  the secrets unencrypted. Whoever has your unlocked watch can see the codes.

So publish only the codes that you need on the wrist. [SECURITY.md](SECURITY.md) has more, and
[docs/privacy.md](docs/privacy.md) is the privacy policy.

## Setup

You need a Linux server with [uv](https://docs.astral.sh/uv/), a host name and a web server with a
valid certificate. The examples use `pebble.example.org` and a user account with a home directory.

### 1. Get the publisher

```sh
git clone https://github.com/fritze-org/pebblente.git ~/pebblente
mkdir -p ~/pebble-sync
cp ~/pebblente/server/{publish.py,nginx.conf,compose.yaml} ~/pebble-sync/
cd ~/pebble-sync
```

### 2a. Source: Ente Auth

Install the current [Ente CLI](https://ente.com/help/cli/install) as `ente` in `~/.local/bin`. The
older CLI, which has the command `account add`, does not work.

A server has no desktop keyring, so create a key for the CLI's vault. The timer uses the same two paths.

```sh
mkdir -p ~/.config/ente-cli ~/.local/share/ente-cli-jobs
(umask 077; set -C; ente vault key generate > ~/.config/ente-cli/vault-key)
export ENTE_CLI_HOME=~/.local/share/ente-cli-jobs
export ENTE_CLI_VAULT_KEY="$(cat ~/.config/ente-cli/vault-key)"
ente account login --app auth
```

In Ente Auth, give the tag `watch` to each code that belongs on the watch. Then create the key and the
sync link; `--tag` selects another tag:

```sh
uv run --script publish.py init --url https://pebble.example.org
```

### 2b. Source: a program

The program prints one `otpauth://totp/...` link per line and exits with status 0. **Everything it
prints is published**, there is no filter. It is started without a shell.

```sh
uv run --script publish.py init --url https://pebble.example.org --source command -- /path/to/program argument
```

If the program fails or takes longer than two minutes, nothing is published and the watch keeps its codes.

### 3. Publish

```sh
uv run --script publish.py run --dry-run    # shows only the names
uv run --script publish.py run              # writes the encrypted file to ~/pebble-sync/www
```

### 4. Web server

Any web server will do that serves the files in `~/pebble-sync/www` over `https`. `compose.yaml` and
`nginx.conf` do it with Docker behind Traefik. Adjust the host, the entry point, the certificate resolver
and the network in `compose.yaml`, then run `docker compose up -d` in `~/pebble-sync`. Publish once before
the first start: otherwise Docker creates the directory `www` for root.

The path in the sync link should not become public, because it shows the size and the times of changes. The
example turns off nginx's access log. If you turned on access logs in Traefik, they contain the path too. With
another web server, turn off directory listings and keep its logs private.

Check it with the part of the sync link before the `#`; it must show one line that starts with `totp-sync:1:`.

```sh
curl https://pebble.example.org/0123456789abcdef0123456789abcdef
```

### 5. Timer

```sh
mkdir -p ~/.config/systemd/user
cp ~/pebblente/server/pebble-sync.service ~/pebblente/server/pebble-sync.timer ~/.config/systemd/user/
systemctl --user daemon-reload
systemctl --user enable --now pebble-sync.timer
loginctl enable-linger      # runs the timer when you are not logged in
systemctl --user start pebble-sync.service && journalctl --user -u pebble-sync.service
```

The service is made for Ente. For a program, replace its command with `systemctl --user edit pebble-sync.service`:

```ini
[Service]
ExecStart=
ExecStart=/usr/bin/env uv run --script %h/pebble-sync/publish.py run
```

### 6. Phone and watch

Install the app: take `watchapp.pbw` from a release, or build it as described below. Open it on the watch,
then open its settings in the phone app, paste the sync link and save. Print the link again with
`uv run --script publish.py link`.

Take care how the link gets to the phone. Good ways are a password manager that you have on both devices, or
an SSH app on the phone in which you print the link. Do not send it by chat or email, where it stays in the
history, and do not open it in a browser, which would keep it, key included, in its own. A camera app that
reads the link from a QR code usually opens it in the browser, too.

The app looks for changes each time it is opened.

## Good to know

- **Remove a code:** remove the tag in Ente. It leaves the watch after the next run of the timer and the
  next start of the app. When the last code goes, the publisher refuses to publish an empty list, because
  that is more often an accident; use `run --allow-empty`.
- **Lost phone or watch, or a leaked link:** the link cannot be revoked for data that somebody already
  has. Replace the link **before** you change any secrets, or the old link gets the new ones too:
  1. Run `uv run --script publish.py rotate`. It waits for a run in progress, deletes the old file and prints
     a new link. The source stays the same, and the timer can keep running.
  2. Change the secrets at the services, and in the source.
  3. Run `uv run --script publish.py run` and save the new link in the settings on the phone.
- **Update the publisher:** stop it with `systemctl --user stop pebble-sync.timer pebble-sync.service` and let
  no run by hand be active, because different versions may not wait for each other. Then replace
  `~/pebble-sync/publish.py` and start the timer again: `systemctl --user start pebble-sync.timer`.
- **Remove everything from the watch:** switch on "Remove the link and the codes" in the settings and save while
  the app is open on the watch. Check that the codes are gone; if the watch was out of reach, open the app
  again with the phone nearby.
- **The saved link is not shown again** in the settings. An empty field keeps it. If none is saved, for example
  on a new phone, saving any setting removes the codes from the watch, so enter the link before you save.
- **Space:** Pebble, Pebble Steel, Time, Time Steel, Time Round and Pebble 2 have 4 kB for all codes, enough
  for about 80 with short names. The newer models hold 100. A list that does not fit is refused as a whole.
- **Server inside your home network:** it needs a certificate that the phone trusts and a normal host name.
  Addresses such as `192.168.1.2` or names ending in `.local` need a permission that the app does not
  request.

## Other sources and publishers

[docs/format.md](docs/format.md) describes the file, with a test vector. The app does not know where the
codes come from. [docs/protocol.md](docs/protocol.md) describes the messages between phone and watch.

## Development

```sh
uv tool install pebble-tool==5.5.1
pebble sdk install 4.44
cd watchapp && pebble build                 # creates build/watchapp.pbw
pebble install --emulator emery

uv run --with cryptography==50.0.1 python -m unittest discover -s server/tests    # publisher
npm ci --ignore-scripts --prefix watchapp   # Clay, for the tests
make -C watchapp/tests                      # watch code, phone code, end to end; needs Node.js 22 and a C compiler
BUNDLE=$PWD/watchapp/build/pebble-js-app.js make -C watchapp/tests js             # the built phone code
```

Run the last four from the top directory. Never use real links, exports or keys in tests, screenshots or the
emulator: there, the settings page opens through a website without `https`, which could read the link. CI
scans the whole history for secrets; `.gitleaks.toml` lists the allowed test values.

### Release

1. Raise the version in `watchapp/package.json` and `watchapp/package-lock.json` to the next `major.minor.0`, and
   add its section to `CHANGELOG.md` and `store/listing.md`. Merge this and wait until CI has succeeded on `main`.
2. On GitHub, start **Actions > Release > Run workflow** on `main`. It takes the app that CI has built, checks
   it and prepares a draft of the release.
3. Install `watchapp.pbw` from the draft and go through [the checklist](docs/checklist.md). Then publish the
   draft, which also creates the tag.

The appstore is separate and stays manual; see [store/listing.md](store/listing.md).

## License

[BSD 3-Clause](LICENSE). [NOTICE](NOTICE) lists the material of others.
