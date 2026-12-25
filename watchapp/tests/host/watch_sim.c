// A watch without a screen for the end-to-end tests: the real transfer.c, codes.c, totp.c and
// store.c. It reads commands from the standard input and ends each answer with a line ".".
//   message HEX    a message from the phone; prints the replies as "reply HEX"
//   restart        the app is closed and opened again
//   reinstall      the storage is erased as well
//   storage N      size of the storage
//   failwrites N   the writes after the next N fail; -1 to end that
//   show TIME      prints the state and, for each code, "name|user|code"

#include <stdio.h>

#include "pebble.h"
#include "store.h"
#include "totp.h"

static CodeList s_list;
static StoreState s_state;
static Transfer s_transfer;
static Prefs s_prefs;

static void start(void) {
  codes_free(&s_list);
  codes_free(&s_transfer.list);
  s_transfer = (Transfer){.running = false};
  s_prefs = store_load_prefs();
  s_state = store_load(&s_list);
}

static void reply(uint8_t kind, uint8_t value, const uint8_t *revision) {
  uint8_t data[REPLY_SIZE];
  transfer_reply(data, kind, value, revision);
  printf("reply ");
  for (int i = 0; i < REPLY_SIZE; i++) {
    printf("%02x", data[i]);
  }
  printf("\n");
}

static void message(const char *hex) {
  static const uint8_t none[REVISION_SIZE];
  uint8_t data[1024];
  size_t size = 0;
  unsigned value;
  while (size < sizeof(data) && sscanf(hex + 2 * size, "%2x", &value) == 1) {
    data[size++] = (uint8_t)value;
  }
  if (size > MESSAGE_MAX) {
    printf("error: does not fit the inbox\n");
    return;
  }
  switch (transfer_message(&s_transfer, data, size, store_capacity(), &s_prefs)) {
    case TRANSFER_NOTHING:
      break;
    case TRANSFER_HELLO:
      reply(MSG_STATE, s_state == STORE_VALID, s_state == STORE_VALID ? s_list.revision : none);
      break;
    case TRANSFER_PREFS:
      store_save_prefs(&s_prefs);
      break;
    case TRANSFER_TOO_LARGE:
      reply(MSG_RESULT, RESULT_TOO_LARGE, s_transfer.list.revision);
      break;
    case TRANSFER_FAILED:
      reply(MSG_RESULT, RESULT_FAILED, s_transfer.list.revision);
      break;
    case TRANSFER_COMPLETE: {
      CodeList list = transfer_take(&s_transfer);
      const bool stored = store_save(&list);
      codes_free(&s_list);
      s_state = stored ? STORE_VALID : STORE_INVALID;
      if (stored) {
        s_list = list;
      } else {
        codes_free(&list);
      }
      reply(MSG_RESULT, stored ? RESULT_STORED : RESULT_FAILED, s_transfer.list.revision);
      break;
    }
  }
}

static void show(unsigned long long now) {
  static const char *const states[] = {"empty", "invalid", "valid"};
  printf("%s timeout=%d wrap=%d\n", states[s_state], s_prefs.timeout, s_prefs.wrap);
  Code code;
  for (int i = 0; codes_get(&s_list, i, &code); i++) {
    printf("%.*s|%.*s|%0*u\n", code.name_size, code.name, code.user_size, code.user, code.digits,
           (unsigned)totp(code.key, code.key_size, now, code.period, code.digits));
  }
}

int main(void) {
  char line[4096];
  start();
  while (fgets(line, sizeof(line), stdin)) {
    long long number = 0;
    sscanf(line, "%*s %lld", &number);
    if (strncmp(line, "message ", 8) == 0) {
      message(line + 8);
    } else if (strncmp(line, "restart", 7) == 0) {
      start();
    } else if (strncmp(line, "reinstall", 9) == 0) {
      fake_wipe();
      start();
    } else if (strncmp(line, "storage", 7) == 0) {
      fake_max_size = (size_t)number;
    } else if (strncmp(line, "failwrites", 10) == 0) {
      fake_writes_left = (int)number;
    } else if (strncmp(line, "show", 4) == 0) {
      show((unsigned long long)number);
    }
    printf(".\n");
    fflush(stdout);
  }
  return 0;
}
