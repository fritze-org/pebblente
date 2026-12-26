# Security

## Report a problem

Please report security problems privately, through GitHub:
**[Report a vulnerability](https://github.com/fritze-org/pebblente/security/advisories/new)**

Do not open a public issue for them, and never include real sync links, exports or secrets.
The latest version is the only one that gets fixes.

## What is protected, and what is not

- The web server, and anyone who fetches the file, sees ciphertext, its size and when it changes.
- Whoever has the sync link can read every published secret.
- The server account that runs the publisher can read everything its source can. With Ente that is all
  codes, not only the tagged ones.
- The phone holds the link and the encrypted file, which together reveal the secrets. The watch holds
  the secrets unencrypted.

Codes on the watch are a second factor next to a password. If the same person can take the phone,
the watch and the password, they no longer help.

## How it works

- The file is encrypted with AES-256-GCM and a random IV. The key is in the part of the sync link after
  the `#`, which is never sent. The app only accepts `https`.
- The app authenticates the file before it uses anything in it, checks every field, and rejects the whole
  file if one is wrong. It rejects a list older than the last one it accepted for the same link. For this
  the phone keeps the last file of the five links used last, until the link is cleared. A server can hold
  back new lists, though; the app cannot notice that.
- The publisher passes secrets only through a pipe and its memory. It never writes them to the disk
  unencrypted, and its messages contain names, but no secrets.
- The configuration of the publisher (`~/.config/pebble-sync/config.json`) contains the key and is readable
  only by its owner. The publisher refuses to work if other users have access to it.
- The publisher prints the sync link only to a terminal, unless told otherwise, so that it does not end up in
  a log by accident. `publish.py rotate` replaces a link and deletes its file. It cannot take back what
  somebody has already copied.
- The settings page of the app says whether a link is saved, but never contains it. The phone still stores it
  unencrypted.
- AES-GCM on the phone, and SHA-1, HMAC and TOTP on the watch, were written for this project, because
  PebbleKit JS and the Pebble SDK do not offer them. They are tested with the vectors of the standards
  and against Node.js. Nobody has audited them. They do not try to resist attacks that measure
  their running time.
- HMAC-SHA-1 is what TOTP uses almost everywhere. The known collisions of SHA-1 do not affect it.
