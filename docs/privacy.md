# Privacy policy of TOTP Sync

The Pebble watchapp TOTP Sync collects no data. Its developers receive nothing from it: there are no
accounts, no analytics, no advertising and no server of the project.

**What the app processes.** The names, account names and secret keys of the authentication codes that you
publish on your own server.

**Where they go.** When the app starts, and when you save its settings, the phone downloads one encrypted
file from the address in the sync link that you entered. It contacts no other address. The request
contains nothing about you, but the operator of that server sees the IP address of your phone, as with
every download. The key that decrypts the file is never sent. The phone sends the decrypted list to
your watch over Bluetooth.

**What is stored.** The phone stores the sync link, your settings and the last encrypted file of up to
five links, also of links that you used before. The watch stores the list with the secret keys,
unencrypted, so that it works without the phone.

**How to delete it.** Switch on "Remove the link and the codes" in the settings and save while the app is
open on the watch. Check that the codes are gone; if the watch was out of reach, open the app again with the
phone nearby.
Do this before you uninstall the app: uninstalling removes the codes from the watch, but the phone app may
keep the link and the encrypted files, in case you install the app again.

**Permissions.** The app uses the internet permission for that one download.

The phone app, the watch and the appstore come from others and have their own policies.

Questions: <https://github.com/fritze-org/pebblente/issues>. Do not post links or secrets there.
