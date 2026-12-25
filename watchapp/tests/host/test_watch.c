// Tests of the watch's C code that does not need a watch.

#include "check.h"
#include "codes.h"
#include "pebble.h"
#include "store.h"
#include "totp.h"
#include "transfer.h"

int g_checks;

static void from_hex(const char *hex, uint8_t *bytes) {
  for (; *hex; hex += 2) {
    unsigned value;
    CHECK(sscanf(hex, "%2x", &value) == 1);
    *bytes++ = (uint8_t)value;
  }
}

static void check_digest(const uint8_t *actual, const char *hex) {
  uint8_t expected[SHA1_SIZE];
  CHECK(strlen(hex) == 2 * SHA1_SIZE);
  from_hex(hex, expected);
  CHECK(memcmp(actual, expected, SHA1_SIZE) == 0);
}

static void sha1(const void *data, size_t size, uint8_t *digest) {
  Sha1 sha;
  sha1_start(&sha);
  sha1_add(&sha, data, size);
  sha1_end(&sha, digest);
}

// ------------------------------------------------------------------------------ algorithms

static void test_sha1(void) {
  uint8_t digest[SHA1_SIZE];
  sha1("abc", 3, digest);  // the examples that belong to FIPS 180-4
  check_digest(digest, "a9993e364706816aba3e25717850c26c9cd0d89d");
  const char *two_blocks = "abcdbcdecdefdefgefghfghighijhijkijkljklmklmnlmnomnopnopq";
  sha1(two_blocks, strlen(two_blocks), digest);
  check_digest(digest, "84983e441c3bd26ebaae4aa1f95129e5e54670f1");
  sha1("", 0, digest);
  check_digest(digest, "da39a3ee5e6b4b0d3255bfef95601890afd80709");

  static uint8_t million[1000000];
  memset(million, 'a', sizeof(million));
  sha1(million, sizeof(million), digest);
  check_digest(digest, "34aa973cd4c4daa4f61eeb2bdbad27316534016f");
}

static void check_hmac(const uint8_t *key, size_t key_size, const uint8_t *data, size_t size,
                       const char *hex) {
  uint8_t mac[SHA1_SIZE], short_key[SHA1_SIZE];
  if (key_size > HMAC_KEY_MAX) {  // as the publisher does it
    sha1(key, key_size, short_key);
    key = short_key;
    key_size = SHA1_SIZE;
  }
  hmac_sha1(key, key_size, data, size, mac);
  check_digest(mac, hex);
}

static void test_hmac(void) {  // RFC 2202
  uint8_t key[80], data[80];
#define TEXT(text) (const uint8_t *)(text), strlen(text)
  memset(key, 0x0b, 20);
  check_hmac(key, 20, TEXT("Hi There"), "b617318655057264e28bc0b6fb378c8ef146be00");
  check_hmac(TEXT("Jefe"), TEXT("what do ya want for nothing?"),
             "effcdf6ae5eb2fa2d27416d5f184df9c259a7c79");
  memset(key, 0xaa, sizeof(key));
  memset(data, 0xdd, 50);
  check_hmac(key, 20, data, 50, "125d7342b9ac11cd91a39af48aa17b4f63f175d3");
  check_hmac(key, 80, TEXT("Test Using Larger Than Block-Size Key - Hash Key First"),
             "aa4ae5e15272d00e95705637ce8a3b55ed402112");
  check_hmac(key, 80,
             TEXT("Test Using Larger Than Block-Size Key and Larger Than One Block-Size Data"),
             "e8e99d0f45237d786d6bbaa7965c7808bbff1a91");
  for (int i = 0; i < 25; i++) {
    key[i] = (uint8_t)(i + 1);
  }
  memset(data, 0xcd, 50);
  check_hmac(key, 25, data, 50, "4c9007f4026250c6bc8414f9bf50c86c2d7235da");
  memset(key, 0x0c, 20);
  check_hmac(key, 20, TEXT("Test With Truncation"), "4c1a03424b55e07fe7f27be1d58bb9324a9a5a04");
}

static void test_totp(void) {
  const uint8_t *key = (const uint8_t *)"12345678901234567890";
  // RFC 4226, appendix D: the counter is the time with a period of one second.
  static const uint32_t hotp[] = {755224, 287082, 359152, 969429, 338314,
                                  254676, 287922, 162583, 399871, 520489};
  for (uint32_t i = 0; i < 10; i++) {
    CHECK(totp(key, 20, i, 1, 6) == hotp[i]);
  }
  // RFC 6238, appendix B; the last one is far beyond 2038.
  static const struct { uint64_t time; uint32_t code; } vectors[] = {
    {59, 94287082}, {1111111109, 7081804}, {1111111111, 14050471},
    {1234567890, 89005924}, {2000000000, 69279037}, {20000000000, 65353130},
  };
  for (size_t i = 0; i < sizeof(vectors) / sizeof(*vectors); i++) {
    CHECK(totp(key, 20, vectors[i].time, 30, 8) == vectors[i].code);
    CHECK(totp(key, 20, vectors[i].time, 30, 6) == vectors[i].code % 1000000);
  }
  // Other key sizes and times. The expected values were made by make_vectors.py, which uses
  // Python's own hmac module.
  static const struct { uint8_t key_size, period, digits; uint64_t time; uint32_t code; } more[] = {
#include "vectors.inc"
  };
  uint8_t counting[HMAC_KEY_MAX];
  for (int i = 0; i < HMAC_KEY_MAX; i++) {
    counting[i] = (uint8_t)(i * 7 + 1);
  }
  CHECK(sizeof(more) / sizeof(*more) >= 4 * 2 * 4);
  for (size_t i = 0; i < sizeof(more) / sizeof(*more); i++) {
    CHECK(totp(counting, more[i].key_size, more[i].time, more[i].period, more[i].digits) ==
          more[i].code);
  }
}

// ----------------------------------------------------------------------------------- lists

static size_t make_record(uint8_t *record, int key_size, int name_size, int user_size, int seed) {
  uint8_t *at = record;
  *at++ = seed % 2 ? 6 : 8;
  *at++ = 30;
  *at++ = (uint8_t)key_size;
  *at++ = (uint8_t)name_size;
  *at++ = (uint8_t)user_size;
  for (int i = 0; i < key_size; i++) *at++ = (uint8_t)(seed + i * 3);
  for (int i = 0; i < name_size; i++) *at++ = (uint8_t)('A' + (seed + i) % 26);
  for (int i = 0; i < user_size; i++) *at++ = (uint8_t)('a' + (seed + i) % 26);
  return (size_t)(at - record);
}

static CodeList make_list(int count, int key_size, int name_size, int user_size, int seed) {
  CodeList list = {.count = (uint8_t)count};
  memset(list.revision, seed, REVISION_SIZE);
  list.records = malloc((size_t)count * RECORD_MAX + 1);
  for (int i = 0; i < count; i++) {
    list.size += (uint16_t)make_record(list.records + list.size, key_size, name_size, user_size,
                                       seed + i);
  }
  return list;
}

static bool same_list(const CodeList *a, const CodeList *b) {
  return a->count == b->count && a->size == b->size &&
         memcmp(a->revision, b->revision, REVISION_SIZE) == 0 &&
         (a->size == 0 || memcmp(a->records, b->records, a->size) == 0);
}

static void test_records(void) {
  uint8_t record[RECORD_MAX];
  Code code;
  const size_t size = make_record(record, 20, 7, 5, 1);
  CHECK(code_read(record, size, &code) == size);
  CHECK(code.digits == 6 && code.period == 30 && code.key == record + 5);
  CHECK(memcmp(code.name, "BCDEFGH", 7) == 0 && memcmp(code.user, "bcdef", 5) == 0);
  for (size_t shorter = 0; shorter < size; shorter++) {
    CHECK(code_read(record, shorter, &code) == 0);
  }
  static const struct { int at; uint8_t value; } bad[] = {
    {0, 7}, {0, 0}, {1, 0}, {2, 0}, {2, 65}, {3, 0}, {3, 49}, {4, 49}, {2, 255},
  };
  for (size_t i = 0; i < sizeof(bad) / sizeof(*bad); i++) {
    uint8_t data[1024] = {0};
    memcpy(data, record, size);
    data[bad[i].at] = bad[i].value;
    CHECK(code_read(data, sizeof(data), &code) == 0);
  }
  CHECK(make_record(record, 64, 48, 48, 1) == RECORD_MAX);
  CHECK(code_read(record, RECORD_MAX, &code) == RECORD_MAX);
}

static void test_find(void) {
  CodeList list = make_list(5, 20, 8, 4, 1);
  uint8_t id[CODE_ID_SIZE];
  Code code;
  CHECK(codes_get(&list, 3, &code) && !codes_get(&list, 5, &code) && !codes_get(&list, -1, &code));
  CHECK(codes_get(&list, 3, &code));
  code_id(&code, id);
  CHECK(codes_find(&list, id) == 3);

  // Renamed: still found by its secret.
  ((char *)code.name)[0] = '!';
  CHECK(codes_find(&list, id) == 3);

  // The same secret twice: the one with the same name wins.
  CodeList twins = make_list(2, 20, 8, 4, 1);
  const size_t half = twins.size / 2;
  memcpy(twins.records + half, twins.records, half);
  twins.records[half + 5 + 20] = '!';
  codes_get(&twins, 1, &code);
  code_id(&code, id);
  CHECK(codes_find(&twins, id) == 1);

  memset(id, 0, sizeof(id));
  CHECK(codes_find(&list, id) == -1);
  codes_free(&list);
  codes_free(&twins);
}

// ------------------------------------------------------------------------------- transfers

static TransferEvent begin(Transfer *transfer, const uint8_t *revision, int count, int size,
                           size_t capacity) {
  uint8_t message[12] = {MSG_BEGIN};
  Prefs prefs;
  memcpy(message + 1, revision, REVISION_SIZE);
  message[9] = (uint8_t)count;
  message[10] = (uint8_t)(size >> 8);
  message[11] = (uint8_t)size;
  return transfer_message(transfer, message, sizeof(message), capacity, &prefs);
}

static TransferEvent send_code(Transfer *transfer, const CodeList *list, int index) {
  uint8_t message[MESSAGE_MAX] = {MSG_CODE, (uint8_t)index};
  Prefs prefs;
  Code code;
  CHECK(codes_get(list, index, &code));
  const size_t size = (size_t)5 + code.key_size + code.name_size + code.user_size;
  memcpy(message + 2, code.record, size);
  return transfer_message(transfer, message, size + 2, 4096, &prefs);
}

static TransferEvent send_kind(Transfer *transfer, uint8_t kind) {
  Prefs prefs;
  return transfer_message(transfer, &kind, 1, 4096, &prefs);
}

static void test_transfer(void) {
  CodeList list = make_list(10, 20, 8, 4, 7);
  Transfer transfer = {.running = false};

  // As it should be, with a repeated record and a repeated END
  CHECK(begin(&transfer, list.revision, list.count, list.size, 4096) == TRANSFER_NOTHING);
  for (int i = 0; i < list.count; i++) {
    CHECK(send_code(&transfer, &list, i) == TRANSFER_NOTHING);
    if (i == 4) {
      CHECK(send_code(&transfer, &list, i) == TRANSFER_NOTHING);
    }
  }
  CHECK(send_kind(&transfer, MSG_END) == TRANSFER_COMPLETE);
  CHECK(send_kind(&transfer, MSG_END) == TRANSFER_NOTHING);
  CodeList received = transfer_take(&transfer);
  CHECK(same_list(&list, &received) && codes_valid(&received));
  codes_free(&received);

  // A missing record, wrong order, and records without a beginning
  for (int missing = 0; missing < list.count; missing++) {
    begin(&transfer, list.revision, list.count, list.size, 4096);
    for (int i = 0; i < list.count; i++) {
      if (i != missing) {
        send_code(&transfer, &list, i);
      }
    }
    CHECK(send_kind(&transfer, MSG_END) == TRANSFER_FAILED);
    CHECK(memcmp(transfer.list.revision, list.revision, REVISION_SIZE) == 0);
  }
  CHECK(send_code(&transfer, &list, 0) == TRANSFER_NOTHING);
  CHECK(send_kind(&transfer, MSG_END) == TRANSFER_NOTHING);

  // A new beginning replaces an unfinished transfer
  begin(&transfer, list.revision, list.count, list.size, 4096);
  send_code(&transfer, &list, 0);
  begin(&transfer, list.revision, list.count, list.size, 4096);
  for (int i = 0; i < list.count; i++) {
    send_code(&transfer, &list, i);
  }
  CHECK(send_kind(&transfer, MSG_END) == TRANSFER_COMPLETE);
  received = transfer_take(&transfer);
  CHECK(same_list(&list, &received));
  codes_free(&received);

  // Sizes and counts that do not match
  CHECK(begin(&transfer, list.revision, list.count, list.size, list.size) == TRANSFER_NOTHING);
  CHECK(begin(&transfer, list.revision, list.count, list.size, list.size - 1u) == TRANSFER_TOO_LARGE);
  CHECK(send_code(&transfer, &list, 0) == TRANSFER_NOTHING && !transfer.running);
  CHECK(begin(&transfer, list.revision, 101, 5000, 100000) == TRANSFER_FAILED);
  CHECK(begin(&transfer, list.revision, 0, 5, 4096) == TRANSFER_FAILED);
  CHECK(begin(&transfer, list.revision, 2, 6, 4096) == TRANSFER_FAILED);
  CHECK(begin(&transfer, list.revision, 1, RECORD_MAX + 1, 4096) == TRANSFER_FAILED);
  for (int wrong = -1; wrong <= 1; wrong += 2) {
    begin(&transfer, list.revision, list.count, list.size + wrong, 4096);
    for (int i = 0; i < list.count; i++) {
      send_code(&transfer, &list, i);
    }
    CHECK(send_kind(&transfer, MSG_END) == TRANSFER_FAILED);
  }

  // A record without content, whose size is made up for by the count
  begin(&transfer, list.revision, 2, 14, 4096);
  Prefs unused;
  transfer_message(&transfer, (const uint8_t[]){MSG_CODE, 0}, 2, 4096, &unused);
  transfer_message(&transfer, (const uint8_t[]){MSG_CODE, 1, 6, 30, 1, 7, 1, 'k', 'E', 'x', 'a',
                                                'm', 'p', 'l', 'e', 'u'}, 16, 4096, &unused);
  CHECK(send_kind(&transfer, MSG_END) == TRANSFER_FAILED);

  // An empty list
  CHECK(begin(&transfer, list.revision, 0, 0, 4096) == TRANSFER_NOTHING);
  CHECK(send_kind(&transfer, MSG_END) == TRANSFER_COMPLETE);
  received = transfer_take(&transfer);
  CHECK(received.count == 0 && codes_valid(&received));

  // Preferences, and random data, which must not do harm
  Prefs prefs = {0};
  CHECK(transfer_message(&transfer, (const uint8_t[]){MSG_PREFS, 1, 44, 1}, 4, 4096, &prefs) ==
        TRANSFER_PREFS);
  CHECK(prefs.timeout == 300 && prefs.wrap);
  srand(1);
  for (int i = 0; i < 200000; i++) {
    uint8_t noise[MESSAGE_MAX];
    const size_t size = (size_t)rand() % sizeof(noise);
    for (size_t j = 0; j < size; j++) {
      noise[j] = (uint8_t)(rand() % (j < 12 ? 9 : 256));
    }
    if (transfer_message(&transfer, noise, size, 4096, &prefs) == TRANSFER_COMPLETE) {
      received = transfer_take(&transfer);
      CHECK(codes_valid(&received));
      codes_free(&received);
    }
  }
  codes_free(&transfer.list);
  codes_free(&list);
}

// --------------------------------------------------------------------------------- storage

static void test_store(void) {
  CodeList loaded = {.count = 0};
  fake_wipe();
  CHECK(store_load(&loaded) == STORE_EMPTY);

  // The largest list for 4 kB, again and again, with the small values also stored
  CHECK(store_capacity() == 4096 - 256);
  const uint8_t id[CODE_ID_SIZE] = {1, 2, 3, 4, 5, 6, 7, 8};
  store_save_prefs(&(Prefs){.timeout = 120, .wrap = true});
  store_save_focus(id);
  CHECK(store_note_refused(id) && !store_note_refused(id));
  for (int seed = 1; seed < 10; seed++) {
    CodeList list = make_list(seed % 2 ? 23 : 80, seed % 2 ? 64 : 20, seed % 2 ? 48 : 13,
                              seed % 2 ? 48 : 10, seed);
    CHECK(list.size <= store_capacity() && list.size > store_capacity() - RECORD_MAX);
    CHECK(store_save(&list));
    CHECK(store_load(&loaded) == STORE_VALID && same_list(&list, &loaded));
    codes_free(&loaded);
    codes_free(&list);
  }
  const Prefs prefs = store_load_prefs();
  uint8_t loaded_id[CODE_ID_SIZE];
  CHECK(prefs.timeout == 120 && prefs.wrap);
  CHECK(store_load_focus(loaded_id) && memcmp(id, loaded_id, sizeof(id)) == 0);

  // Interrupted after any number of writes: either the old list, the new list or "invalid"
  CodeList old_list = make_list(60, 20, 8, 8, 3), new_list = make_list(70, 20, 8, 8, 4);
  int invalid = 0;
  for (int writes = 0; writes < 20; writes++) {
    fake_wipe();
    fake_writes_left = -1;
    CHECK(store_save(&old_list));
    fake_writes_left = writes;
    const bool saved = store_save(&new_list);
    fake_writes_left = -1;
    const StoreState state = store_load(&loaded);
    CHECK(saved == (state == STORE_VALID));
    if (state == STORE_VALID) {
      CHECK(same_list(&loaded, &new_list));
      codes_free(&loaded);
    } else {
      invalid++;
      CHECK(loaded.count == 0 && loaded.records == NULL);
    }
    CHECK(store_save(&new_list));  // the next sync repairs it
    CHECK(store_load(&loaded) == STORE_VALID && same_list(&loaded, &new_list));
    codes_free(&loaded);
  }
  CHECK(invalid > 5);

  // Damaged content and an unknown format
  uint8_t header[32];
  const int header_size = persist_read_data(1, header, sizeof(header));
  header[0]++;
  persist_write_data(1, header, (size_t)header_size);
  CHECK(store_load(&loaded) == STORE_INVALID);
  CHECK(store_save(&new_list));
  persist_delete(101);
  CHECK(store_load(&loaded) == STORE_INVALID);

  // 100 of the largest codes on the watches with more storage
  fake_wipe();
  fake_max_size = 1048576;
  CodeList largest = make_list(100, 64, 48, 48, 9);
  CHECK(largest.size == 100 * RECORD_MAX);
  CHECK(store_save(&largest));
  CHECK(store_load(&loaded) == STORE_VALID && same_list(&loaded, &largest));
  codes_free(&loaded);

  CodeList empty = {.count = 0};
  CHECK(store_save(&empty) && !persist_exists(100));
  CHECK(store_load(&loaded) == STORE_VALID && loaded.count == 0);
  fake_max_size = 4096;
  codes_free(&largest);
  codes_free(&old_list);
  codes_free(&new_list);
}

int main(void) {
  test_sha1();
  test_hmac();
  test_totp();
  test_records();
  test_find();
  test_transfer();
  test_store();
  printf("%d checks passed\n", g_checks);
  return 0;
}
