# Changes

The workflow "Release" uses the section of the current version as release notes, so each paragraph and point is one line.

## 1.1.0

The app needs your own server with the publisher; see the [README](https://github.com/fritze-org/pebblente/blob/v1.1.0/README.md#setup). To install it, open `watchapp.pbw` in the Pebble app on the phone.

App:

- The settings no longer show the saved sync link. An empty field keeps it.
- The new switch "Remove the link and the codes" replaces emptying the field.
- The link of version 1.0.0 is taken over. If you go back to 1.0.0, paste the link again.

Publisher:

- `publish.py rotate` replaces a leaked sync link in one step.
- `init`, `link` and `rotate` print the link only to a terminal, unless `--allow-pipe` is given.
- The publisher refuses a `config.json` that other users have access to. `chmod 600` fixes it.
- To update, stop the timer and any run before you replace `publish.py`; see "Update the publisher" in the
  README. The sync link stays the same.

## 1.0.0

First version.
