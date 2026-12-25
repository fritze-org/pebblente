#include "store.h"

#include <pebble.h>

// The header says whether the chunks can be trusted. It is marked invalid before the first chunk
// changes and valid after the last one was written.
//   format, valid, revision (8), count, size (2)
#define FORMAT 1
#define HEADER_SIZE (2 + REVISION_SIZE + 3)

enum {
  KEY_HEADER = 1,
  KEY_PREFS = 2,
  KEY_FOCUS = 3,
  KEY_REFUSED = 4,
  KEY_CHUNKS = 100,  // and following
};

#define CHUNK_SIZE PERSIST_DATA_MAX_LENGTH
#define CHUNKS_MAX ((CODES_MAX * RECORD_MAX + CHUNK_SIZE - 1) / CHUNK_SIZE)

// Room for the header and the small values.
#define RESERVE 256

size_t store_capacity(void) {
  return persist_get_max_size() - RESERVE;
}

static bool write_header(const CodeList *list, bool valid) {
  uint8_t header[HEADER_SIZE] = {FORMAT, valid};
  memcpy(header + 2, list->revision, REVISION_SIZE);
  header[2 + REVISION_SIZE] = list->count;
  header[3 + REVISION_SIZE] = list->size >> 8;
  header[4 + REVISION_SIZE] = list->size & 0xff;
  return persist_write_data(KEY_HEADER, header, sizeof(header)) == (int)sizeof(header);
}

static size_t chunk_size(const CodeList *list, size_t offset) {
  const size_t rest = list->size - offset;
  return rest < CHUNK_SIZE ? rest : CHUNK_SIZE;
}

StoreState store_load(CodeList *list) {
  uint8_t header[HEADER_SIZE];
  if (!persist_exists(KEY_HEADER)) {
    return STORE_EMPTY;
  }
  if (persist_get_size(KEY_HEADER) != HEADER_SIZE ||
      persist_read_data(KEY_HEADER, header, sizeof(header)) != HEADER_SIZE ||
      header[0] != FORMAT || header[1] != 1) {
    return STORE_INVALID;
  }

  CodeList loaded = {
    .count = header[2 + REVISION_SIZE],
    .size = header[3 + REVISION_SIZE] << 8 | header[4 + REVISION_SIZE],
  };
  memcpy(loaded.revision, header + 2, REVISION_SIZE);
  bool complete = true;
  if (loaded.size > 0) {
    loaded.records = malloc(loaded.size);
    complete = loaded.records != NULL;
  }
  for (size_t offset = 0; complete && offset < loaded.size; offset += CHUNK_SIZE) {
    const int size = chunk_size(&loaded, offset);
    complete = persist_read_data(KEY_CHUNKS + offset / CHUNK_SIZE, loaded.records + offset,
                                 size) == size;
  }
  if (!complete || !codes_valid(&loaded)) {
    if (loaded.records) {
      codes_free(&loaded);
    }
    return STORE_INVALID;
  }
  *list = loaded;
  return STORE_VALID;
}

bool store_save(const CodeList *list) {
  if (!write_header(list, false)) {
    // The storage may be too full even for this. Without a header there is no list either.
    persist_delete(KEY_HEADER);
    if (persist_exists(KEY_HEADER)) {
      return false;
    }
  }
  // All old chunks go first: the space of a value is only free for others once it is deleted.
  for (int i = 0; i < CHUNKS_MAX; i++) {
    if (persist_exists(KEY_CHUNKS + i)) {
      persist_delete(KEY_CHUNKS + i);
    }
  }
  for (size_t offset = 0; offset < list->size; offset += CHUNK_SIZE) {
    const int size = chunk_size(list, offset);
    if (persist_write_data(KEY_CHUNKS + offset / CHUNK_SIZE, list->records + offset, size) != size) {
      write_header(list, false);
      return false;
    }
  }
  return write_header(list, true);
}

Prefs store_load_prefs(void) {
  Prefs prefs = {.timeout = 0};
  uint8_t data[3];
  if (persist_read_data(KEY_PREFS, data, sizeof(data)) == (int)sizeof(data)) {
    prefs.timeout = data[0] << 8 | data[1];
    prefs.wrap = data[2] != 0;
  }
  return prefs;
}

// Writes only what changed, to spare the flash memory.
static bool write_if_new(uint32_t key, const uint8_t *data, size_t size) {
  uint8_t old[REVISION_SIZE];
  if (persist_get_size(key) == (int)size &&
      persist_read_data(key, old, size) == (int)size && memcmp(old, data, size) == 0) {
    return false;
  }
  persist_write_data(key, data, size);
  return true;
}

void store_save_prefs(const Prefs *prefs) {
  const uint8_t data[3] = {prefs->timeout >> 8, prefs->timeout & 0xff, prefs->wrap};
  write_if_new(KEY_PREFS, data, sizeof(data));
}

bool store_load_focus(uint8_t id[CODE_ID_SIZE]) {
  return persist_read_data(KEY_FOCUS, id, CODE_ID_SIZE) == CODE_ID_SIZE;
}

void store_save_focus(const uint8_t id[CODE_ID_SIZE]) {
  write_if_new(KEY_FOCUS, id, CODE_ID_SIZE);
}

bool store_note_refused(const uint8_t revision[REVISION_SIZE]) {
  return write_if_new(KEY_REFUSED, revision, REVISION_SIZE);
}
