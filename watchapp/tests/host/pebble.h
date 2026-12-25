#pragma once

// Stands in for the SDK's pebble.h when store.c is compiled on a computer. Only the persistent
// storage, with its limits as measured in the SDK 4.44 emulator: a value that is overwritten
// needs its space twice for a moment, a deleted one is free at once.

#include <stdbool.h>
#include <stddef.h>
#include <stdint.h>
#include <stdlib.h>
#include <string.h>

#define PERSIST_DATA_MAX_LENGTH 256

bool persist_exists(uint32_t key);
int persist_get_size(uint32_t key);
int persist_read_data(uint32_t key, void *buffer, size_t size);
int persist_write_data(uint32_t key, const void *data, size_t size);
int persist_delete(uint32_t key);
size_t persist_get_max_size(void);

// For the tests.
extern size_t fake_max_size;
extern int fake_writes_left;  // the writes after this many fail; negative for no limit
void fake_wipe(void);
