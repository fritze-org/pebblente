#include "totp.h"

static uint32_t rotl(uint32_t word, int count) {
  return word << count | word >> (32 - count);
}

// FIPS 180-4, 6.1.3: the schedule is a circular queue of sixteen words.
static void compress(Sha1 *sha) {
  uint32_t *w = sha->schedule;
  uint32_t a = sha->hash[0], b = sha->hash[1], c = sha->hash[2], d = sha->hash[3], e = sha->hash[4];

  for (int t = 0; t < 80; t++) {
    const int s = t & 15;
    if (t >= 16) {
      w[s] = rotl(w[(s + 13) & 15] ^ w[(s + 8) & 15] ^ w[(s + 2) & 15] ^ w[s], 1);
    }

    uint32_t mix;  // f_t(b, c, d) + K_t
    switch (t / 20) {
      case 0:  mix = ((b & c) ^ (~b & d)) + 0x5a827999; break;
      case 1:  mix = (b ^ c ^ d) + 0x6ed9eba1; break;
      case 2:  mix = ((b & c) ^ (b & d) ^ (c & d)) + 0x8f1bbcdc; break;
      default: mix = (b ^ c ^ d) + 0xca62c1d6; break;
    }

    const uint32_t next = rotl(a, 5) + mix + e + w[s];
    e = d;
    d = c;
    c = rotl(b, 30);
    b = a;
    a = next;
  }

  sha->hash[0] += a;
  sha->hash[1] += b;
  sha->hash[2] += c;
  sha->hash[3] += d;
  sha->hash[4] += e;
}

static void add_byte(Sha1 *sha, uint8_t byte) {
  // Four shifts push the previous content out of a word, so it needs no clearing between blocks.
  uint32_t *word = &sha->schedule[sha->length / 4 % 16];
  *word = *word << 8 | byte;
  sha->length++;
  if (sha->length % 64 == 0) {
    compress(sha);
  }
}

void sha1_start(Sha1 *sha) {
  *sha = (Sha1){.hash = {0x67452301, 0xefcdab89, 0x98badcfe, 0x10325476, 0xc3d2e1f0}};
}

void sha1_add(Sha1 *sha, const uint8_t *data, size_t size) {
  while (size--) {
    add_byte(sha, *data++);
  }
}

void sha1_end(Sha1 *sha, uint8_t digest[SHA1_SIZE]) {
  const uint64_t bits = (uint64_t)sha->length * 8;
  add_byte(sha, 0x80);
  while (sha->length % 64 != 56) {
    add_byte(sha, 0);
  }
  for (int shift = 56; shift >= 0; shift -= 8) {
    add_byte(sha, (uint8_t)(bits >> shift));
  }
  for (int i = 0; i < SHA1_SIZE; i++) {
    digest[i] = (uint8_t)(sha->hash[i / 4] >> (24 - i % 4 * 8));
  }
}

// H(K xor pad, data): the inner and the outer half of HMAC differ only in the pad and the data.
static void padded_hash(const uint8_t *key, size_t key_size, uint8_t pad, const uint8_t *data,
                        size_t size, uint8_t digest[SHA1_SIZE]) {
  Sha1 sha;
  sha1_start(&sha);
  for (size_t i = 0; i < HMAC_KEY_MAX; i++) {
    add_byte(&sha, (i < key_size ? key[i] : 0) ^ pad);
  }
  sha1_add(&sha, data, size);
  sha1_end(&sha, digest);
}

void hmac_sha1(const uint8_t *key, size_t key_size, const uint8_t *data, size_t size,
               uint8_t mac[SHA1_SIZE]) {
  uint8_t inner[SHA1_SIZE];
  padded_hash(key, key_size, 0x36, data, size, inner);
  padded_hash(key, key_size, 0x5c, inner, sizeof(inner), mac);
}

uint32_t totp(const uint8_t *key, size_t key_size, uint64_t time, uint8_t period, uint8_t digits) {
  // RFC 6238: the moving factor is the number of elapsed periods, as eight bytes.
  uint64_t steps = time / period;
  uint8_t counter[8];
  for (int i = 7; i >= 0; i--) {
    counter[i] = (uint8_t)steps;
    steps >>= 8;
  }

  uint8_t mac[SHA1_SIZE];
  hmac_sha1(key, key_size, counter, sizeof(counter), mac);

  // RFC 4226, 5.3: the last four bits select four bytes, of which 31 bits are used.
  const uint8_t *chosen = mac + (mac[SHA1_SIZE - 1] & 15);
  uint32_t number = 0;
  for (int i = 0; i < 4; i++) {
    number = number << 8 | chosen[i];
  }
  number &= 0x7fffffff;

  uint32_t limit = 1;
  while (digits--) {
    limit *= 10;
  }
  return number % limit;
}
