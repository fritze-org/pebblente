#pragma once

#include "codes.h"

// The watch's side of the protocol in docs/protocol.md. Every message is one byte array whose
// first byte is its kind. No pebble.h here: this is also compiled and tested on a computer.

enum {
  MSG_HELLO = 1,   // phone: no content
  MSG_STATE = 2,   // watch: 1 if a list is stored, revision
  MSG_PREFS = 3,   // phone: timeout in seconds (2), wrap around (1)
  MSG_BEGIN = 4,   // phone: revision, number of codes (1), total size (2)
  MSG_CODE = 5,    // phone: index (1), record
  MSG_END = 6,     // phone: no content
  MSG_RESULT = 7,  // watch: result (1), revision
};

enum { RESULT_STORED = 0, RESULT_TOO_LARGE = 1, RESULT_FAILED = 2 };

#define MESSAGE_MAX (2 + RECORD_MAX)
#define REPLY_SIZE (2 + REVISION_SIZE)

typedef struct {
  uint16_t timeout;  // seconds, 0 for none
  bool wrap;
} Prefs;

typedef enum {
  TRANSFER_NOTHING,    // part of a transfer, or a message to ignore
  TRANSFER_HELLO,      // answer with the state
  TRANSFER_PREFS,      // the preferences were filled in
  TRANSFER_TOO_LARGE,  // answer with the result; nothing was kept
  TRANSFER_FAILED,     // answer with the result; nothing was kept
  TRANSFER_COMPLETE,   // the list is valid; take it with transfer_take()
} TransferEvent;

typedef struct {
  CodeList list;    // the list being received; its revision also stands in the results
  uint16_t filled;  // bytes received
  uint8_t next;     // index of the next record
  bool running;
} Transfer;

// Handles one message. The capacity is what the storage can hold.
TransferEvent transfer_message(Transfer *transfer, const uint8_t *data, size_t size,
                               size_t capacity, Prefs *prefs);

// Moves the complete list out of the transfer. The caller frees it.
CodeList transfer_take(Transfer *transfer);

// Fills in a STATE or RESULT message.
void transfer_reply(uint8_t reply[REPLY_SIZE], uint8_t kind, uint8_t value, const uint8_t *revision);
