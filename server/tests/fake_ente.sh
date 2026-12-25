#!/bin/sh
# Stands in for the Ente CLI: prints the file named by FAKE_EXPORT.
[ "$*" = "auth export --plaintext --output - --no-input" ] || exit 2
cat "$FAKE_EXPORT"
