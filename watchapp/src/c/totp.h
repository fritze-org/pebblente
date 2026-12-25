#pragma once

#include <stddef.h>
#include <stdint.h>

// SHA-1 (FIPS 180-4), HMAC (RFC 2104) and TOTP (RFC 6238). Written from the text of the standards.
// No pebble.h here: these files are also compiled and tested on a computer.

#define SHA1_SIZE 20
#define HMAC_KEY_MAX 64

typedef struct {
  uint32_t hash[5];
  uint32_t schedule[16];
  uint32_t length;  // bytes taken so far
} Sha1;

void sha1_start(Sha1 *sha);
void sha1_add(Sha1 *sha, const uint8_t *data, size_t size);
void sha1_end(Sha1 *sha, uint8_t digest[SHA1_SIZE]);

// The key must have at most HMAC_KEY_MAX bytes; the publisher shortens longer ones.
void hmac_sha1(const uint8_t *key, size_t key_size, const uint8_t *data, size_t size,
               uint8_t mac[SHA1_SIZE]);

// The code for a Unix time, as a number below 10^digits.
uint32_t totp(const uint8_t *key, size_t key_size, uint64_t time, uint8_t period, uint8_t digits);
