#include "transfer.h"

#include <stdlib.h>
#include <string.h>

static uint16_t read16(const uint8_t *data) {
  return (uint16_t)(data[0] << 8 | data[1]);
}

static void stop(Transfer *transfer) {
  uint8_t revision[REVISION_SIZE];
  memcpy(revision, transfer->list.revision, sizeof(revision));
  codes_free(&transfer->list);
  memcpy(transfer->list.revision, revision, sizeof(revision));
  transfer->running = false;
}

static TransferEvent begin(Transfer *transfer, const uint8_t *data, size_t size, size_t capacity) {
  if (size != REVISION_SIZE + 3) {
    return TRANSFER_NOTHING;
  }
  stop(transfer);
  memcpy(transfer->list.revision, data, REVISION_SIZE);
  const uint8_t count = data[REVISION_SIZE];
  const uint16_t total = read16(data + REVISION_SIZE + 1);
  if (count > CODES_MAX || total < count * (RECORD_HEAD + 2) || total > count * RECORD_MAX) {
    return TRANSFER_FAILED;
  }
  if (total > capacity) {
    return TRANSFER_TOO_LARGE;
  }
  if (total > 0) {
    transfer->list.records = malloc(total);
    if (!transfer->list.records) {
      return TRANSFER_TOO_LARGE;
    }
  }
  transfer->list.count = count;
  transfer->list.size = total;
  transfer->filled = 0;
  transfer->next = 0;
  transfer->running = true;
  return TRANSFER_NOTHING;
}

static void add(Transfer *transfer, const uint8_t *data, size_t size) {
  // A record that comes twice was repeated by the phone because the acknowledgement got lost.
  if (!transfer->running || size < 2 || data[0] != transfer->next) {
    return;
  }
  const uint8_t *record = data + 1;
  Code code;
  if (transfer->next >= transfer->list.count ||
      code_read(record, size - 1, &code) != size - 1 ||
      size - 1 > (size_t)(transfer->list.size - transfer->filled)) {
    return;  // the list stays incomplete, which END reports
  }
  memcpy(transfer->list.records + transfer->filled, record, size - 1);
  transfer->filled += size - 1;
  transfer->next++;
}

static TransferEvent end(Transfer *transfer) {
  if (!transfer->running) {
    return TRANSFER_NOTHING;
  }
  if (transfer->next != transfer->list.count || transfer->filled != transfer->list.size) {
    stop(transfer);
    return TRANSFER_FAILED;
  }
  transfer->running = false;
  return TRANSFER_COMPLETE;
}

TransferEvent transfer_message(Transfer *transfer, const uint8_t *data, size_t size,
                               size_t capacity, Prefs *prefs) {
  if (size < 1) {
    return TRANSFER_NOTHING;
  }
  const uint8_t kind = *data++;
  size--;
  switch (kind) {
    case MSG_HELLO:
      return TRANSFER_HELLO;
    case MSG_PREFS:
      if (size != 3) {
        return TRANSFER_NOTHING;
      }
      *prefs = (Prefs){.timeout = read16(data), .wrap = data[2] != 0};
      return TRANSFER_PREFS;
    case MSG_BEGIN:
      return begin(transfer, data, size, capacity);
    case MSG_CODE:
      add(transfer, data, size);
      return TRANSFER_NOTHING;
    case MSG_END:
      return end(transfer);
    default:
      return TRANSFER_NOTHING;
  }
}

CodeList transfer_take(Transfer *transfer) {
  CodeList list = transfer->list;
  transfer->list.records = NULL;
  transfer->list.count = 0;
  transfer->list.size = 0;
  return list;
}

void transfer_reply(uint8_t reply[REPLY_SIZE], uint8_t kind, uint8_t value,
                    const uint8_t *revision) {
  reply[0] = kind;
  reply[1] = value;
  memcpy(reply + 2, revision, REVISION_SIZE);
}
