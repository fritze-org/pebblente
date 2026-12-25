#include <pebble.h>

#include "codes.h"
#include "list_view.h"
#include "store.h"
#include "transfer.h"

#define KEY_REPEAT_MS 120
#define NOTICE_MS 10000

#define SETUP_PAGE "github.com/\nfritze-org/pebblente"
static const char TEXT_NO_LINK[] =
    "No codes yet\nEnter the sync link in this app's settings on the phone.\n"
    "Setup guide:\n" SETUP_PAGE;
static const char TEXT_NO_CODES[] = "No codes\nThe published list is empty.";
static const char TEXT_SYNC_NEEDED[] =
    "Sync needed\nOpen this app again while the phone is connected.";
static const char TEXT_TOO_LARGE[] =
    "List too large\nThis watch cannot store it. Publish fewer codes.";
static const char TEXT_TOO_LARGE_KEPT[] =
    "List too large\nThis watch cannot store it. The old codes were kept. Publish fewer codes.";

static struct {
  Window *window;
  Layer *list_layer;
  Layer *text_layer;
  const char *text;
  Window *notice_window;
  Layer *notice_layer;
  AppTimer *notice_timer;
  AppTimer *exit_timer;

  CodeList list;
  StoreState state;
  bool refused;  // the newest list was too large
  Prefs prefs;
  Transfer transfer;
} s_app;

// ---------------------------------------------------------------------------------------- texts

// The first line is a title.
static void draw_message(GContext *ctx, GRect bounds, const char *text) {
  const bool large = PBL_DISPLAY_HEIGHT >= 200;
  GFont title_font = fonts_get_system_font(large ? FONT_KEY_GOTHIC_28_BOLD
                                                 : FONT_KEY_GOTHIC_24_BOLD);
  GFont body_font = fonts_get_system_font(large ? FONT_KEY_GOTHIC_24 : FONT_KEY_GOTHIC_18);
  const char *body = strchr(text, '\n');
  char title[20];
  const size_t title_size = body++ - text;
  memcpy(title, text, title_size);
  title[title_size] = '\0';

  const GRect box = grect_inset(bounds, GEdgeInsets(0, PBL_IF_ROUND_ELSE(bounds.size.w / 9, 5)));
  const GTextOverflowMode mode = GTextOverflowModeWordWrap;
  const GSize title_box =
      graphics_text_layout_get_content_size(title, title_font, box, mode, GTextAlignmentCenter);
  const GSize body_box =
      graphics_text_layout_get_content_size(body, body_font, box, mode, GTextAlignmentCenter);
  int y = (bounds.size.h - title_box.h - body_box.h) / 2 - 5;

  graphics_context_set_fill_color(ctx, GColorWhite);
  graphics_fill_rect(ctx, bounds, 0, GCornerNone);
  graphics_context_set_text_color(ctx, GColorBlack);
  graphics_draw_text(ctx, title, title_font,
                     GRect(box.origin.x, y, box.size.w, title_box.h + 8), mode,
                     GTextAlignmentCenter, NULL);
  y += title_box.h + 2;
  graphics_draw_text(ctx, body, body_font,
                     GRect(box.origin.x, y, box.size.w, body_box.h + 8), mode,
                     GTextAlignmentCenter, NULL);
}

static void draw_text_layer(Layer *layer, GContext *ctx) {
  draw_message(ctx, layer_get_bounds(layer), s_app.text);
}

static bool cleared(void) {
  static const uint8_t none[REVISION_SIZE];
  return memcmp(s_app.list.revision, none, REVISION_SIZE) == 0;
}

// Shows either the list or the reason why there is none.
static void refresh(void) {
  if (s_app.state == STORE_INVALID) {
    s_app.text = TEXT_SYNC_NEEDED;
  } else if (s_app.state == STORE_EMPTY || cleared()) {
    s_app.text = TEXT_NO_LINK;
  } else {
    s_app.text = TEXT_NO_CODES;
  }
  if (s_app.refused && s_app.list.count == 0) {
    s_app.text = TEXT_TOO_LARGE;
  }
  const bool has_codes = s_app.list.count > 0;
  layer_set_hidden(s_app.list_layer, !has_codes);
  layer_set_hidden(s_app.text_layer, has_codes);
  layer_mark_dirty(s_app.text_layer);
}

// --------------------------------------------------------------------------------- inactivity

static void leave(void *context) {
  s_app.exit_timer = NULL;
  window_stack_pop_all(true);
}

static void note_activity(void) {
  if (s_app.exit_timer) {
    app_timer_cancel(s_app.exit_timer);
    s_app.exit_timer = NULL;
  }
  if (s_app.prefs.timeout > 0) {
    s_app.exit_timer = app_timer_register(s_app.prefs.timeout * 1000, leave, NULL);
  }
}

// ------------------------------------------------------------------------------------- notice

// For a list that was refused while older codes are still there: shown once per list.

static void close_notice(void *context) {
  s_app.notice_timer = NULL;
  window_stack_remove(s_app.notice_window, true);
}

static void notice_click(ClickRecognizerRef recognizer, void *context) {
  note_activity();
  window_stack_remove(s_app.notice_window, true);
}

static void notice_clicks(void *context) {
  window_single_click_subscribe(BUTTON_ID_UP, notice_click);
  window_single_click_subscribe(BUTTON_ID_SELECT, notice_click);
  window_single_click_subscribe(BUTTON_ID_DOWN, notice_click);
  window_single_click_subscribe(BUTTON_ID_BACK, notice_click);
}

static void draw_notice(Layer *layer, GContext *ctx) {
  draw_message(ctx, layer_get_bounds(layer), TEXT_TOO_LARGE_KEPT);
}

static void notice_load(Window *window) {
  Layer *root = window_get_root_layer(window);
  s_app.notice_layer = layer_create(layer_get_bounds(root));
  layer_set_update_proc(s_app.notice_layer, draw_notice);
  layer_add_child(root, s_app.notice_layer);
  s_app.notice_timer = app_timer_register(NOTICE_MS, close_notice, NULL);
}

static void notice_unload(Window *window) {
  if (s_app.notice_timer) {
    app_timer_cancel(s_app.notice_timer);
    s_app.notice_timer = NULL;
  }
  layer_destroy(s_app.notice_layer);
  window_destroy(s_app.notice_window);
  s_app.notice_window = NULL;
}

static void show_notice(void) {
  if (s_app.notice_window) {
    return;
  }
  s_app.notice_window = window_create();
  window_set_click_config_provider(s_app.notice_window, notice_clicks);
  window_set_window_handlers(s_app.notice_window, (WindowHandlers){
    .load = notice_load,
    .unload = notice_unload,
  });
  window_stack_push(s_app.notice_window, true);
}

// -------------------------------------------------------------------------------------- phone

static void reply(uint8_t kind, uint8_t value, const uint8_t *revision) {
  uint8_t data[REPLY_SIZE];
  transfer_reply(data, kind, value, revision);
  DictionaryIterator *message;
  // If this fails, the phone hears nothing and asks again.
  if (app_message_outbox_begin(&message) == APP_MSG_OK) {
    dict_write_data(message, MESSAGE_KEY_MESSAGE, data, sizeof(data));
    app_message_outbox_send();
  }
}

static bool get_focus_id(uint8_t id[CODE_ID_SIZE]) {
  Code code;
  if (!codes_get(&s_app.list, list_view_get_focus(s_app.list_layer), &code)) {
    return false;
  }
  code_id(&code, id);
  return true;
}

static uint8_t accept_list(void) {
  CodeList list = transfer_take(&s_app.transfer);
  uint8_t id[CODE_ID_SIZE];
  const bool had_focus = get_focus_id(id) || store_load_focus(id);
  const bool stored = store_save(&list);

  codes_free(&s_app.list);
  if (stored) {
    s_app.list = list;
  } else {
    codes_free(&list);
  }
  s_app.state = stored ? STORE_VALID : STORE_INVALID;
  s_app.refused = false;

  const int index = had_focus ? codes_find(&s_app.list, id) : 0;
  if (index >= 0) {
    list_view_set_focus(s_app.list_layer, index);
  }
  list_view_reload(s_app.list_layer);
  refresh();
  return stored ? RESULT_STORED : RESULT_FAILED;
}

static void received(DictionaryIterator *message, void *context) {
  const Tuple *tuple = dict_find(message, MESSAGE_KEY_MESSAGE);
  if (!tuple || tuple->type != TUPLE_BYTE_ARRAY) {
    return;
  }
  static const uint8_t none[REVISION_SIZE];
  const uint8_t *revision = s_app.transfer.list.revision;
  switch (transfer_message(&s_app.transfer, tuple->value->data, tuple->length, store_capacity(),
                           &s_app.prefs)) {
    case TRANSFER_NOTHING:
      break;
    case TRANSFER_HELLO:
      if (s_app.state == STORE_VALID) {
        reply(MSG_STATE, 1, s_app.list.revision);
      } else {
        reply(MSG_STATE, 0, none);
      }
      break;
    case TRANSFER_PREFS:
      store_save_prefs(&s_app.prefs);
      list_view_set_wrap(s_app.list_layer, s_app.prefs.wrap);
      note_activity();
      break;
    case TRANSFER_TOO_LARGE:
      reply(MSG_RESULT, RESULT_TOO_LARGE, revision);
      s_app.refused = true;
      refresh();
      if (store_note_refused(revision) && s_app.list.count > 0) {
        show_notice();
      }
      break;
    case TRANSFER_FAILED:
      reply(MSG_RESULT, RESULT_FAILED, revision);
      break;
    case TRANSFER_COMPLETE:
      reply(MSG_RESULT, accept_list(), revision);
      break;
  }
}

// ------------------------------------------------------------------------------------- window

static void every_second(struct tm *now, TimeUnits changed) {
  layer_mark_dirty(s_app.list_layer);
}

static void move_click(ClickRecognizerRef recognizer, void *context) {
  note_activity();
  const int rows = click_recognizer_get_button_id(recognizer) == BUTTON_ID_UP ? -1 : 1;
  // Holding a button stops at the end; only a new press wraps around.
  list_view_move(s_app.list_layer, rows, !click_recognizer_is_repeating(recognizer));
}

static void select_click(ClickRecognizerRef recognizer, void *context) {
  note_activity();
}

static void clicks(void *context) {
  window_single_repeating_click_subscribe(BUTTON_ID_UP, KEY_REPEAT_MS, move_click);
  window_single_repeating_click_subscribe(BUTTON_ID_DOWN, KEY_REPEAT_MS, move_click);
  window_single_click_subscribe(BUTTON_ID_SELECT, select_click);
}

#ifdef PBL_TOUCH
static void touched(const TouchEvent *event, void *context) {
  note_activity();
  if (s_app.list.count > 0) {
    list_view_touch(s_app.list_layer, event);
  }
}
#endif

static void window_load(Window *window) {
  Layer *root = window_get_root_layer(window);
  const GRect bounds = layer_get_bounds(root);
  s_app.list_layer = list_view_create(bounds, &s_app.list);
  list_view_set_wrap(s_app.list_layer, s_app.prefs.wrap);
  s_app.text_layer = layer_create(bounds);
  layer_set_update_proc(s_app.text_layer, draw_text_layer);
  layer_add_child(root, s_app.list_layer);
  layer_add_child(root, s_app.text_layer);

  uint8_t id[CODE_ID_SIZE];
  if (store_load_focus(id)) {
    list_view_set_focus(s_app.list_layer, codes_find(&s_app.list, id));
  }
  refresh();
}

static void window_unload(Window *window) {
  uint8_t id[CODE_ID_SIZE];
  if (get_focus_id(id)) {
    store_save_focus(id);
  }
  list_view_destroy(s_app.list_layer);
  layer_destroy(s_app.text_layer);
}

static void window_appear(Window *window) {
  tick_timer_service_subscribe(SECOND_UNIT, every_second);
#ifdef PBL_TOUCH
  touch_service_subscribe(touched, NULL);
#endif
}

static void window_disappear(Window *window) {
  tick_timer_service_unsubscribe();
#ifdef PBL_TOUCH
  touch_service_unsubscribe();
#endif
}

int main(void) {
  s_app.prefs = store_load_prefs();
  s_app.state = store_load(&s_app.list);

  s_app.window = window_create();
  window_set_click_config_provider(s_app.window, clicks);
  window_set_window_handlers(s_app.window, (WindowHandlers){
    .load = window_load,
    .unload = window_unload,
    .appear = window_appear,
    .disappear = window_disappear,
  });
  window_stack_push(s_app.window, true);
  note_activity();

  app_message_register_inbox_received(received);
  app_message_open(dict_calc_buffer_size(1, MESSAGE_MAX), dict_calc_buffer_size(1, REPLY_SIZE));

  app_event_loop();

  app_message_deregister_callbacks();
  window_destroy(s_app.window);
  codes_free(&s_app.transfer.list);
  codes_free(&s_app.list);
}
