"""Writes vectors.inc: TOTP codes calculated with Python's own hmac module."""
import hmac
import struct
from pathlib import Path

lines = []
for key_size in (1, 20, 63, 64):
    key = bytes((i * 7 + 1) % 256 for i in range(key_size))
    for digits in (6, 8):
        for period, time in ((30, 0), (30, 1790000000), (60, 2147483648), (255, 4294967295),
                             (1, 4102444800), (30, 253402300799)):
            mac = hmac.digest(key, struct.pack(">Q", time // period), "sha1")
            at = mac[-1] % 16
            code = (int.from_bytes(mac[at:at + 4], "big") % 2**31) % 10**digits
            lines.append(f"  {{{key_size}, {period}, {digits}, {time}ull, {code}}},\n")
Path(__file__).with_name("vectors.inc").write_text("".join(lines))
