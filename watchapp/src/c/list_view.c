#include "list_view.h"

#include "totp.h"

#if PBL_DISPLAY_HEIGHT >= 200
#define ROW_HEIGHT 40
#define ROW_FONT FONT_KEY_GOTHIC_24
#define ROW_FONT_HEIGHT 24
#define NAME_FONT FONT_KEY_GOTHIC_28_BOLD
#define NAME_HEIGHT 30
#define USER_FONT FONT_KEY_GOTHIC_18
#define USER_HEIGHT 20
#define TIME_FONT FONT_KEY_GOTHIC_18_BOLD
#define TIME_HEIGHT 18
#define TIME_WIDTH 42
#define CODE_HEIGHT 46
#define MARGIN 8
#else
#define ROW_HEIGHT 30
#define ROW_FONT FONT_KEY_GOTHIC_18
#define ROW_FONT_HEIGHT 18
#define NAME_FONT FONT_KEY_GOTHIC_18_BOLD
#define NAME_HEIGHT 20
#define USER_FONT FONT_KEY_GOTHIC_14
#define USER_HEIGHT 16
#define TIME_FONT FONT_KEY_GOTHIC_14_BOLD
#define TIME_HEIGHT 14
#define TIME_WIDTH 32
#define CODE_HEIGHT 38
#define MARGIN 5
#endif
#define PADDING 5
#define FOCUS_HEIGHT (PADDING + NAME_HEIGHT + USER_HEIGHT + CODE_HEIGHT + TIME_HEIGHT + 2 * PADDING)

// On a round display, a focused row in the middle has nearly the full width, the others less.
#define FOCUS_INSET PBL_IF_ROUND_ELSE(PBL_DISPLAY_WIDTH / 10, MARGIN)
#define ROW_INSET PBL_IF_ROUND_ELSE(PBL_DISPLAY_WIDTH / 5, MARGIN)
#define TEXT_ALIGNMENT PBL_IF_ROUND_ELSE(GTextAlignmentCenter, GTextAlignmentLeft)

#define FOCUS_COLOR PBL_IF_COLOR_ELSE(GColorOxfordBlue, GColorBlack)
#define BAR_COLOR PBL_IF_COLOR_ELSE(GColorVividCerulean, GColorWhite)
#define URGENT_COLOR PBL_IF_COLOR_ELSE(GColorChromeYellow, GColorWhite)
#define URGENT_SECONDS 5

typedef struct {
  const char *key;
  uint8_t height;
} CodeFont;

// From large to small. The first one in which a code fits is used.
static const CodeFont CODE_FONTS[] = {
#if PBL_DISPLAY_HEIGHT >= 200
  {FONT_KEY_LECO_42_NUMBERS, 42},
  {FONT_KEY_LECO_36_BOLD_NUMBERS, 36},
#endif
  {FONT_KEY_LECO_32_BOLD_NUMBERS, 32},
  {FONT_KEY_LECO_26_BOLD_NUMBERS_AM_PM, 26},
  {FONT_KEY_LECO_20_BOLD_NUMBERS, 20},
};

typedef struct {
  const CodeList *list;
  int focus;
  bool wrap;
#ifdef PBL_TOUCH
  AppTimer *coast_timer;
  uint32_t touched_at;  // time of the last movement, in milliseconds
  int touch_start;      // y
  int touch_last;       // y
  int travel;           // movement not yet turned into rows
  int speed;            // pixels per second, positive for upwards
  bool dragging;
#endif
} ListView;

static ListView *view_of(const Layer *layer) {
  return layer_get_data(layer);
}

// The y position of the content at the top edge of the layer.
static int scroll_offset(const ListView *view, int height) {
  const int centered = view->focus * ROW_HEIGHT - (height - FOCUS_HEIGHT) / 2;
#ifdef PBL_ROUND
  return centered;
#else
  const int last = (view->list->count - 1) * ROW_HEIGHT + FOCUS_HEIGHT - height;
  return centered < 0 || last < 0 ? 0 : centered > last ? last : centered;
#endif
}

static void draw_text(GContext *ctx, const char *text, size_t size, const char *font, GRect box,
                      int font_height, GTextAlignment alignment) {
  char buffer[TEXT_MAX + 1];
  memcpy(buffer, text, size);
  buffer[size] = '\0';
  // The Gothic fonts leave some space above the letters; a line is a bit higher than its font.
  box.origin.y -= font_height / 5;
  box.size.h = font_height + font_height / 3;
  graphics_draw_text(ctx, buffer, fonts_get_system_font(font), box,
                     GTextOverflowModeTrailingEllipsis, alignment, NULL);
}

static int text_width(const char *text, GFont font) {
  return graphics_text_layout_get_content_size(text, font, GRect(0, 0, 500, 60),
                                               GTextOverflowModeWordWrap, GTextAlignmentLeft).w;
}

static void draw_code(GContext *ctx, const Code *code, uint32_t number, GRect box) {
  char groups[2][5];
  const int half = code->digits / 2;
  for (int i = code->digits - 1; i >= 0; i--) {
    groups[i / half][i % half] = '0' + number % 10;
    number /= 10;
  }
  groups[0][half] = groups[1][half] = '\0';

  GFont font = NULL;
  int height = 0, widths[2] = {0, 0}, gap = 0, total = 0;
  for (size_t i = 0; i < ARRAY_LENGTH(CODE_FONTS); i++) {
    font = fonts_get_system_font(CODE_FONTS[i].key);
    height = CODE_FONTS[i].height;
    gap = height / 3;
    widths[0] = text_width(groups[0], font);
    widths[1] = text_width(groups[1], font);
    total = widths[0] + gap + widths[1];
    if (total <= box.size.w) {
      break;
    }
  }
  int x = box.origin.x + PBL_IF_ROUND_ELSE((box.size.w - total) / 2, 0);
  const int y = box.origin.y + (box.size.h - height) / 2 - height / 8;
  for (int i = 0; i < 2; i++) {
    graphics_draw_text(ctx, groups[i], font, GRect(x, y, widths[i] + 4, height + 8),
                       GTextOverflowModeWordWrap, GTextAlignmentLeft, NULL);
    x += widths[i] + gap;
  }
  memset(groups, 0, sizeof(groups));
}

static void draw_time_left(GContext *ctx, int left, int period, GRect box) {
  char text[8];
  const int size = snprintf(text, sizeof(text), "%d s", left);
  draw_text(ctx, text, size, TIME_FONT,
            GRect(box.origin.x + box.size.w - TIME_WIDTH, box.origin.y, TIME_WIDTH, box.size.h),
            TIME_HEIGHT, GTextAlignmentRight);

  GRect bar = GRect(box.origin.x, box.origin.y + box.size.h / 2 - 3,
                    box.size.w - TIME_WIDTH - 2, 8);
  graphics_draw_rect(ctx, bar);
  bar = grect_inset(bar, GEdgeInsets(2));
  bar.size.w = bar.size.w * left / period;
  graphics_context_set_fill_color(ctx, left <= URGENT_SECONDS ? URGENT_COLOR : BAR_COLOR);
  graphics_fill_rect(ctx, bar, 0, GCornerNone);
}

static void draw_focused_row(GContext *ctx, const Code *code, GRect row) {
  graphics_context_set_fill_color(ctx, FOCUS_COLOR);
  graphics_fill_rect(ctx, row, 0, GCornerNone);
  graphics_context_set_text_color(ctx, GColorWhite);
  graphics_context_set_stroke_color(ctx, GColorWhite);

  // time() is UTC. It is signed and has 32 bits here; as an unsigned number it lasts until 2106.
  const uint32_t now = (uint32_t)time(NULL);
  const int left = code->period - now % code->period;

  GRect box = grect_inset(row, GEdgeInsets(PADDING, FOCUS_INSET));
  // The upper and lower lines of a tall row reach into the narrow parts of a round display.
  const int narrow = PBL_IF_ROUND_ELSE(PBL_DISPLAY_WIDTH / 14, 0);
  const GRect inner = grect_inset(box, GEdgeInsets(0, narrow));
  int y = box.origin.y;
  draw_text(ctx, code->name, code->name_size, NAME_FONT,
            GRect(inner.origin.x, y, inner.size.w, NAME_HEIGHT), NAME_HEIGHT - 2, TEXT_ALIGNMENT);
  y += NAME_HEIGHT;
  draw_text(ctx, code->user, code->user_size, USER_FONT,
            GRect(box.origin.x, y, box.size.w, USER_HEIGHT), USER_HEIGHT - 2, TEXT_ALIGNMENT);
  y += USER_HEIGHT;
  draw_code(ctx, code, totp(code->key, code->key_size, now, code->period, code->digits),
            GRect(box.origin.x, y, box.size.w, CODE_HEIGHT));
  y += CODE_HEIGHT;
  draw_time_left(ctx, left, code->period, GRect(inner.origin.x, y, inner.size.w, TIME_HEIGHT));
}

static void draw_row(GContext *ctx, const Code *code, GRect row, bool line_above) {
  graphics_context_set_text_color(ctx, GColorBlack);
  draw_text(ctx, code->name, code->name_size, ROW_FONT,
            GRect(ROW_INSET, row.origin.y + (ROW_HEIGHT - ROW_FONT_HEIGHT) / 2,
                  row.size.w - 2 * ROW_INSET, ROW_FONT_HEIGHT),
            ROW_FONT_HEIGHT, TEXT_ALIGNMENT);
  if (line_above) {
    graphics_context_set_stroke_color(ctx, PBL_IF_COLOR_ELSE(GColorLightGray, GColorBlack));
    graphics_draw_line(ctx, GPoint(ROW_INSET, row.origin.y),
                       GPoint(row.size.w - ROW_INSET, row.origin.y));
  }
}

static void draw(Layer *layer, GContext *ctx) {
  const ListView *view = view_of(layer);
  const GRect bounds = layer_get_bounds(layer);
  graphics_context_set_fill_color(ctx, GColorWhite);
  graphics_fill_rect(ctx, bounds, 0, GCornerNone);

  int y = -scroll_offset(view, bounds.size.h);
  for (int i = 0; i < view->list->count && y < bounds.size.h; i++) {
    const int height = i == view->focus ? FOCUS_HEIGHT : ROW_HEIGHT;
    Code code;
    if (y + height > 0 && codes_get(view->list, i, &code)) {
      const GRect row = GRect(0, y, bounds.size.w, height);
      if (i == view->focus) {
        draw_focused_row(ctx, &code, row);
      } else {
        draw_row(ctx, &code, row, i > 0 && i != view->focus + 1);
      }
    }
    y += height;
  }
}

Layer *list_view_create(GRect frame, const CodeList *list) {
  Layer *layer = layer_create_with_data(frame, sizeof(ListView));
  *view_of(layer) = (ListView){.list = list};
  layer_set_update_proc(layer, draw);
  return layer;
}

static void stop_coasting(ListView *view) {
#ifdef PBL_TOUCH
  if (view->coast_timer) {
    app_timer_cancel(view->coast_timer);
    view->coast_timer = NULL;
  }
#endif
}

void list_view_destroy(Layer *layer) {
  stop_coasting(view_of(layer));
  layer_destroy(layer);
}

void list_view_reload(Layer *layer) {
  stop_coasting(view_of(layer));
  list_view_set_focus(layer, view_of(layer)->focus);
}

void list_view_set_wrap(Layer *layer, bool wrap) {
  view_of(layer)->wrap = wrap;
}

int list_view_get_focus(const Layer *layer) {
  return view_of(layer)->focus;
}

void list_view_set_focus(Layer *layer, int index) {
  ListView *view = view_of(layer);
  const int last = view->list->count - 1;
  view->focus = index > last ? (last < 0 ? 0 : last) : index < 0 ? 0 : index;
  layer_mark_dirty(layer);
}

void list_view_move(Layer *layer, int rows, bool may_wrap) {
  ListView *view = view_of(layer);
  const int count = view->list->count;
  int index = view->focus + rows;
  if (view->wrap && may_wrap && count > 0) {
    index = (index % count + count) % count;
  }
  list_view_set_focus(layer, index);
}

#ifdef PBL_TOUCH

#define DRAG_THRESHOLD 10
#define COAST_INTERVAL 30
#define COAST_SPEED_MIN 200
#define COAST_SPEED_MAX 3000

static uint32_t milliseconds(void) {
  time_t seconds;
  uint16_t ms;
  time_ms(&seconds, &ms);
  return (uint32_t)seconds * 1000 + ms;
}

// The focus follows the finger: one row for each height of a row.
static void travel(Layer *layer, int distance) {
  ListView *view = view_of(layer);
  view->travel += distance;
  const int rows = view->travel / ROW_HEIGHT;
  if (rows != 0) {
    view->travel -= rows * ROW_HEIGHT;
    list_view_move(layer, rows, false);
  }
}

// After a fast stroke the list goes on for a while and slows down.
static void coast(void *context) {
  Layer *layer = context;
  ListView *view = view_of(layer);
  view->coast_timer = NULL;
  travel(layer, view->speed * COAST_INTERVAL / 1000);
  view->speed = view->speed * 15 / 16;
  if (abs(view->speed) >= COAST_SPEED_MIN) {
    view->coast_timer = app_timer_register(COAST_INTERVAL, coast, layer);
  }
}

static void focus_at(Layer *layer, int y) {
  ListView *view = view_of(layer);
  const int content = y + scroll_offset(view, layer_get_bounds(layer).size.h);
  const int focused_top = view->focus * ROW_HEIGHT;
  if (content < 0) {
    return;
  }
  int index = view->focus;
  if (content < focused_top) {
    index = content / ROW_HEIGHT;
  } else if (content >= focused_top + FOCUS_HEIGHT) {
    index = view->focus + 1 + (content - focused_top - FOCUS_HEIGHT) / ROW_HEIGHT;
  }
  if (index < view->list->count) {
    list_view_set_focus(layer, index);
  }
}

void list_view_touch(Layer *layer, const TouchEvent *event) {
  ListView *view = view_of(layer);
  const uint32_t now = milliseconds();
  switch (event->type) {
    case TouchEvent_Touchdown:
      // A touch also stops a moving list, and then does not select anything.
      view->dragging = view->coast_timer != NULL;
      stop_coasting(view);
      view->touch_start = view->touch_last = event->y;
      view->touched_at = now;
      view->travel = view->speed = 0;
      break;
    case TouchEvent_PositionUpdate: {
      if (!view->dragging && abs(event->y - view->touch_start) < DRAG_THRESHOLD) {
        break;
      }
      view->dragging = true;
      const int distance = view->touch_last - event->y;
      const int elapsed = now - view->touched_at;
      if (elapsed > 0) {
        view->speed = (view->speed + distance * 1000 / elapsed) / 2;
        view->touched_at = now;
      }
      view->touch_last = event->y;
      travel(layer, distance);
      break;
    }
    case TouchEvent_Liftoff:
      if (!view->dragging) {
        focus_at(layer, event->y);
      } else if (now - view->touched_at < 100 && abs(view->speed) >= COAST_SPEED_MIN) {
        const int limit = COAST_SPEED_MAX;
        view->speed = view->speed > limit ? limit : view->speed < -limit ? -limit : view->speed;
        view->coast_timer = app_timer_register(COAST_INTERVAL, coast, layer);
      }
      break;
  }
}

#endif
