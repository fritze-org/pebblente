# The published file

This is everything that the publisher and the app have to agree on. A program that produces
such a file can replace `server/publish.py`; it does not matter where its codes come from.

## File

One line of ASCII text. One newline at the end is allowed, nothing else.

    totp-sync:1:<iv>:<ciphertext and tag>

- The encryption is AES-256-GCM with a random IV of 96 bits and a tag of 128 bits.
- The additional authenticated data is `totp-sync:1` in ASCII.
- The IV and the ciphertext with the appended tag are base64url without padding. Unused bits of
  the last character must be zero, as all common encoders produce it.
- A key must never be used twice with the same IV. Take the IV from a good random source each time.

The app fetches the file with a GET request over `https` and expects the status 200. Anybody may be
able to read the file, but it should not be cached (`Cache-Control: no-store`). Some phone apps
may need the header `Access-Control-Allow-Origin: *`.

## Sync link

    https://host/path#<key>

The key has 256 bits, written as base64url without padding: 43 characters. It is never sent to the
server. The path should not be guessable, so that the size and the times of changes are not public.
A user name or password in the address is not supported.

## Content

The plaintext is JSON in UTF-8.

```json
{"ts": 1790000000, "codes": [
  {"name": "Example", "user": "alice", "key": "<base64url HMAC key>", "digits": 6, "period": 30}
]}
```

| Field | Rule |
| --- | --- |
| `ts` | Unix time of publishing, a whole number, strictly greater than in the previous file |
| `codes` | at most 100 codes, in the order in which the watch shows them; may be empty |
| `name` | issuer, else user, else `Account`; 1 to 48 bytes of UTF-8, cut at a character boundary |
| `user` | account name, 0 to 48 bytes, cut the same way; empty if equal to `name` |
| `key` | the decoded secret (not Base32), 1 to 64 bytes as base64url without padding; a longer key is replaced by its SHA-1 digest, as RFC 2104 says |
| `digits` | 6 or 8 |
| `period` | 1 to 255 seconds |

The codes are TOTP (RFC 6238) with HMAC-SHA-1 and the Unix epoch as start. The app rejects the whole
file if one field breaks a rule. It ignores fields that it does not know.

The app also rejects a file with a lower `ts` than the last one it accepted for the same link, so
that a server cannot bring back an old list. To publish an unchanged list, leave the file alone.

Two codes with the same name are told apart by `user`, which the watch shows.

## Test vector

Never use this key for anything else. The link:

```text
https://pebble.example.org/0123456789abcdef0123456789abcdef#AAECAwQFBgcICQoLDA0ODxAREhMUFRYXGBkaGxwdHh8
```

The IV is the bytes 100 to 111. The file, here broken into several lines:

```text
totp-sync:1:ZGVmZ2hpamtsbW5v:MzmqFVvTZ6kHUm_Y6lVazW7gZWXvCYBQnYrXapXCyC2202KFNHP2dJGWWhPfN
7mqaXmixUEmKEuf04D0hOTcqDKullqfMXVB3l2jOXa_fKIhAVJO9vTDrLzFeZA6MWJz6hj1Fx8-mkSL1vy1x3_Rh0Y
JuizxBJVPkBfy3L-WMuVoXCTaAFEqCeVrI3bs8n64tOXRZDsu_7ALsy0KtmLHvahZFC2i8daXSXSDk4UTyrrl0_efG
5Eiqgpofizguin-t3J7fzMt3ckvjJrr5uOkCaXxEw
```

The content:

```text
{"ts":1790000000,"codes":[{"name":"Example","user":"alice","key":"MTIzNDU2Nzg5MDEyMzQ1Njc4OTA","digits":8,"period":30},{"name":"Zürich","user":"","key":"SGVsbG8h3q2-7w","digits":6,"period":60}]}
```

The first code uses the secret of RFC 6238, so it shows `94287082` at the Unix time 59.
