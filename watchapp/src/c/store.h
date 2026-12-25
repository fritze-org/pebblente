#pragma once

#include "codes.h"
#include "transfer.h"

// Persistent storage of the watchapp.

typedef enum {
  STORE_EMPTY,    // nothing was ever stored
  STORE_INVALID,  // writing was interrupted, or the format is unknown
  STORE_VALID,
} StoreState;

// The largest list, in bytes, that fits.
size_t store_capacity(void);

// Reads the stored list. The list is only filled in if the result is STORE_VALID.
StoreState store_load(CodeList *list);

// Replaces the stored list. If this fails, the storage is left marked as invalid.
bool store_save(const CodeList *list);

Prefs store_load_prefs(void);
void store_save_prefs(const Prefs *prefs);

// The focused code. False if there is none.
bool store_load_focus(uint8_t id[CODE_ID_SIZE]);
void store_save_focus(const uint8_t id[CODE_ID_SIZE]);

// Remembers the revision of a list that did not fit. True if it is a different one than before.
bool store_note_refused(const uint8_t revision[REVISION_SIZE]);
