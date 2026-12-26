# Checks on a real watch and phone

The emulator has shown these, a real device has not. Use made-up codes first, for example a program
that prints two `otpauth://` links. Never enter a real sync link in the emulator: its settings page opens
through a website without `https`, which could read the link.

1. **First start:** the app shows "No codes yet" and points to the settings.
2. **Settings:** they open on the phone and look right. Paste the sync link, save. The codes appear
   within a few seconds. Open the settings again: they say that a link is saved, but do not show it. Change the
   timeout and save with the field left empty: the codes stay.
3. **Codes:** compare three with another authenticator, one of them just after it changes.
4. **Without the phone:** switch Bluetooth off, open the app. The codes are there at once and right.
5. **Update:** add a code in the source, run the publisher, open the app. It appears without a restart.
   Remove one: it disappears.
6. **Moving:** short presses, holding a button, touch, and wrap around on and off. After a restart the same
   code is selected.
7. **Reading:** is the text large enough, also outdoors? Is the time left clear?
8. **Leave when not used:** set 30 seconds and wait.
9. **Wrong link:** change a character after the `#` and save. A notification explains it, the codes stay.
10. **Clear:** switch on "Remove the link and the codes" and save with the app open. The codes leave the watch.
11. **Ente:** a tagged code arrives; one in the trash and one without the tag do not.
12. **Timer:** `systemctl --user list-timers` shows the next run; the watch follows a change by itself.
13. **New link:** run `publish.py rotate` and `publish.py run`. With the old link, saving the settings shows a
    notification and the codes stay. With the new link, the codes arrive.
