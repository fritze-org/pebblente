#include "pebble.h"

#define SLOTS 256

typedef struct {
  bool used;
  uint32_t key;
  size_t size;
  uint8_t data[PERSIST_DATA_MAX_LENGTH];
} Slot;

static Slot s_slots[SLOTS];
size_t fake_max_size = 4096;
int fake_writes_left = -1;

static Slot *find(uint32_t key) {
  for (int i = 0; i < SLOTS; i++) {
    if (s_slots[i].used && s_slots[i].key == key) {
      return &s_slots[i];
    }
  }
  return NULL;
}

void fake_wipe(void) {
  memset(s_slots, 0, sizeof(s_slots));
}

bool persist_exists(uint32_t key) {
  return find(key) != NULL;
}

int persist_get_size(uint32_t key) {
  const Slot *slot = find(key);
  return slot ? (int)slot->size : -1;
}

int persist_read_data(uint32_t key, void *buffer, size_t size) {
  const Slot *slot = find(key);
  if (!slot) {
    return -1;
  }
  size = size < slot->size ? size : slot->size;
  memcpy(buffer, slot->data, size);
  return (int)size;
}

int persist_write_data(uint32_t key, const void *data, size_t size) {
  if (fake_writes_left == 0) {
    return -1;
  }
  size_t used = 0;
  Slot *slot = find(key);
  for (int i = 0; i < SLOTS; i++) {
    used += s_slots[i].used ? s_slots[i].size : 0;
    if (!slot && !s_slots[i].used) {
      slot = &s_slots[i];
    }
  }
  if (size > PERSIST_DATA_MAX_LENGTH || used + size > fake_max_size) {
    return -6;
  }
  if (fake_writes_left > 0) {
    fake_writes_left--;
  }
  *slot = (Slot){.used = true, .key = key, .size = size};
  memcpy(slot->data, data, size);
  return (int)size;
}

int persist_delete(uint32_t key) {
  Slot *slot = find(key);
  if (slot) {
    slot->used = false;
  }
  return slot ? 0 : -1;
}

size_t persist_get_max_size(void) {
  return fake_max_size;
}
