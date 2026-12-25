#pragma once

#include <stdbool.h>
#include <stddef.h>
#include <stdint.h>

// The list of codes as it travels from the phone and as it is stored: packed records, one after
// the other. A record is
//   digits, period, key size, name size, user size (one byte each), key, name, user
// No pebble.h here: these files are also compiled and tested on a computer.

#define CODES_MAX 100
#define KEY_MAX 64
#define TEXT_MAX 48
#define RECORD_HEAD 5
#define RECORD_MAX (RECORD_HEAD + KEY_MAX + 2 * TEXT_MAX)
#define REVISION_SIZE 8

typedef struct {
  const uint8_t *record;
  const uint8_t *key;
  const char *name;  // not terminated
  const char *user;  // not terminated
  uint8_t digits;
  uint8_t period;
  uint8_t key_size;
  uint8_t name_size;
  uint8_t user_size;
} Code;

typedef struct {
  uint8_t revision[REVISION_SIZE];
  uint8_t count;
  uint16_t size;
  uint8_t *records;  // from malloc, NULL if size is 0
} CodeList;

// Reads the record at the start of the data. Returns its size, or 0 if it is not valid.
size_t code_read(const uint8_t *data, size_t available, Code *code);

// Whether the records are valid and fill the list exactly.
bool codes_valid(const CodeList *list);

bool codes_get(const CodeList *list, int index, Code *code);

// Identifies a code without its position: the first half stands for the secret, the second half
// for the whole record.
#define CODE_ID_SIZE 8
void code_id(const Code *code, uint8_t id[CODE_ID_SIZE]);

// The position of the code with this id; if it was renamed, the one with the same secret; else -1.
int codes_find(const CodeList *list, const uint8_t id[CODE_ID_SIZE]);

void codes_free(CodeList *list);
