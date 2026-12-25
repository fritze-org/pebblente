#pragma once

#include <pebble.h>

#include "codes.h"

// The scrolling list. One row is focused: it is larger and shows the code.

Layer *list_view_create(GRect frame, const CodeList *list);
void list_view_destroy(Layer *layer);

// To be called when the content of the list changed.
void list_view_reload(Layer *layer);

void list_view_set_wrap(Layer *layer, bool wrap);

int list_view_get_focus(const Layer *layer);
void list_view_set_focus(Layer *layer, int index);

// Moves the focus by a number of rows. At the ends it wraps around if that is switched on and
// allowed for this step.
void list_view_move(Layer *layer, int rows, bool may_wrap);

#ifdef PBL_TOUCH
void list_view_touch(Layer *layer, const TouchEvent *event);
#endif
