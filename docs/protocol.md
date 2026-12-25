# Messages between phone and watch

This is internal to the app: both sides are always installed together.

Every message is one byte array under the AppMessage key `MESSAGE`. Its first byte is the kind.
Numbers of two bytes have the high byte first.

| Kind | Name | Direction | Content after the first byte |
| --- | --- | --- | --- |
| 1 | `HELLO` | phone to watch | nothing |
| 2 | `STATE` | watch to phone | 1 if a list is stored, else 0; its revision (8) |
| 3 | `PREFS` | phone to watch | inactivity timeout in seconds (2), wrap around (1) |
| 4 | `BEGIN` | phone to watch | revision (8), number of codes (1), total size of the records (2) |
| 5 | `CODE` | phone to watch | index (1), record |
| 6 | `END` | phone to watch | nothing |
| 7 | `RESULT` | watch to phone | 0 stored, 1 too large, 2 failed; revision (8) |

A record holds one code: digits (1), period (1), sizes of key, name and user (1 each), key, name,
user. It has at most 165 bytes. The watch stores the records in this form, one after the other.

The revision is the first 8 bytes of the GCM tag of the published file. After the link was
cleared, the phone sends an empty list with 8 zero bytes.

1. The watch only ever answers. Messages that it sent before the phone's JavaScript was ready could
   get lost, so the phone starts with `HELLO`.
2. The phone sends the next message after the previous one was acknowledged. It tries four times.
3. If the revisions differ, the phone sends `BEGIN`, the records and `END`. `BEGIN` always starts
   from scratch. The watch ignores a record with an unexpected index; that also covers one that was
   repeated because its acknowledgement got lost.
4. The watch checks the list as a whole at `END` before it writes anything. It can already refuse
   a list that is too large at `BEGIN`.
5. If anything is lost, nothing happens until the app is opened the next time. Then the revisions
   differ again.
