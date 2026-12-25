#include "codes.h"

#include <stdlib.h>
#include <string.h>

#include "totp.h"

size_t code_read(const uint8_t *data, size_t available, Code *code) {
  if (available < RECORD_HEAD) {
    return 0;
  }
  *code = (Code){
    .record = data,
    .digits = data[0],
    .period = data[1],
    .key_size = data[2],
    .name_size = data[3],
    .user_size = data[4],
  };
  const size_t size = (size_t)RECORD_HEAD + code->key_size + code->name_size + code->user_size;
  if ((code->digits != 6 && code->digits != 8) || code->period == 0 ||
      code->key_size == 0 || code->key_size > KEY_MAX ||
      code->name_size == 0 || code->name_size > TEXT_MAX ||
      code->user_size > TEXT_MAX || size > available) {
    return 0;
  }
  code->key = data + RECORD_HEAD;
  code->name = (const char *)code->key + code->key_size;
  code->user = code->name + code->name_size;
  return size;
}

bool codes_valid(const CodeList *list) {
  size_t used = 0;
  Code code;
  for (int i = 0; i < list->count; i++) {
    const size_t size = code_read(list->records + used, list->size - used, &code);
    if (size == 0) {
      return false;
    }
    used += size;
  }
  return used == list->size && list->count <= CODES_MAX;
}

bool codes_get(const CodeList *list, int index, Code *code) {
  if (index < 0 || index >= list->count) {
    return false;
  }
  size_t used = 0;
  while (true) {
    const size_t size = code_read(list->records + used, list->size - used, code);
    if (size == 0 || index-- == 0) {
      return size != 0;
    }
    used += size;
  }
}

void code_id(const Code *code, uint8_t id[CODE_ID_SIZE]) {
  const size_t whole = (size_t)RECORD_HEAD + code->key_size + code->name_size + code->user_size;
  const uint8_t *parts[] = {code->key, code->record};
  const size_t sizes[] = {code->key_size, whole};
  for (int half = 0; half < 2; half++) {
    Sha1 sha;
    uint8_t digest[SHA1_SIZE];
    sha1_start(&sha);
    sha1_add(&sha, parts[half], sizes[half]);
    sha1_end(&sha, digest);
    memcpy(id + half * CODE_ID_SIZE / 2, digest, CODE_ID_SIZE / 2);
  }
}

int codes_find(const CodeList *list, const uint8_t id[CODE_ID_SIZE]) {
  int same_secret = -1;
  size_t used = 0;
  for (int i = 0; i < list->count; i++) {
    Code code;
    const size_t size = code_read(list->records + used, list->size - used, &code);
    if (size == 0) {
      break;
    }
    used += size;
    uint8_t candidate[CODE_ID_SIZE];
    code_id(&code, candidate);
    if (memcmp(candidate, id, CODE_ID_SIZE) == 0) {
      return i;
    }
    if (same_secret < 0 && memcmp(candidate, id, CODE_ID_SIZE / 2) == 0) {
      same_secret = i;
    }
  }
  return same_secret;
}

void codes_free(CodeList *list) {
  if (list->records) {
    memset(list->records, 0, list->size);
    free(list->records);
  }
  *list = (CodeList){.count = 0};
}
