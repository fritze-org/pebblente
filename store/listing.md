# Appstore listing

Prepared, not submitted. **Submitting makes the app public at once; there is no review. It needs the
owner's explicit yes, each time.**

| Field | Value |
| --- | --- |
| Name | TOTP Sync |
| Category | Tools & Utilities |
| Version | 1.1.0 |
| Source | https://github.com/fritze-org/pebblente |
| Privacy policy | https://github.com/fritze-org/pebblente/blob/main/docs/privacy.md |
| Icons | `icon_80.png`, `icon_144.png` |
| Screenshots | `screenshots/`, two for each platform, with made-up accounts |

## Description

> You need your own server for this app: it runs a small open source publisher. Sources: Ente Auth
> (through its command line tool), or any program that prints otpauth:// links. This is an unofficial app,
> not affiliated with or approved by Ente or Pebble.
>
> TOTP Sync is an authenticator that shows your 2FA codes on your watch and keeps them up to date by
> itself. Add or remove a code in the source, and the watch follows.
>
> - Works without the phone once the codes are on the watch
> - Shows only the selected code, with the time left
> - Buttons on all models, touch where the watch has it
> - The published file is encrypted; the key never leaves the sync link
> - No accounts, no tracking, no server of ours
>
> Please note: the watch stores the secrets unencrypted, and whoever has your sync link can read them.
> Publish only the codes that you need on your wrist.
>
> Supported: TOTP with SHA-1, 6 or 8 digits.
>
> Setup guide, source code and privacy policy: https://github.com/fritze-org/pebblente

## Release notes for 1.1.0

> - The settings no longer show the saved sync link. An empty field keeps it.
> - A new switch in the settings removes the link and the codes from the watch.

## Release notes for 1.0.0

> First version.

## Before submitting

1. The checks in `docs/checklist.md` on a real watch and phone.
2. Read the current rules at developer.repebble.com again, including the distribution agreement.
3. Check again that no other app is called "TOTP Sync".
4. Build from a clean checkout of the release, and look at the bundle's version.
