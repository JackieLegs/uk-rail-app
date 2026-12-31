#include <pebble.h>

#include <stdio.h>
#include <string.h>
#include <time.h>

#include "presentation.h"

#define MAX_DEPARTURES 20
#define MAX_CALLING_POINTS 12
#define MAX_ROWS_TEXT 1800
#define MAX_CHOICE_ROWS_TEXT 2800
#define PERSIST_ROUTE_KEY 1
#define PERSIST_PIN_KEY 2
#define PERSIST_SETTINGS_KEY 3
#define APP_VERSION "1.0.0"
#define MSG_QUEUE_SLOTS 16
#define MAX_CHOICES 10
#define CHOICE_STATION_FROM 1
#define CHOICE_STATION_TO 2
#define CHOICE_RECENT_JOURNEYS 3
#define CHOICE_FAVOURITES 4
#define CHOICE_DELETE_FAVOURITES 5
#define CHOICE_JOURNEY_INFO 19
#define CHOICE_ABOUT 20
#define ENTRY_CHARSET "ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789 #-<'"

typedef struct {
  char from[8];
  char to[8];
  char from_name[48];
  char to_name[48];
} RouteData;

typedef struct {
  int large_text;
  int colours;
  int clock12;
  int sort_expected;
  int favourites_format;
  int departure_count;
} AppSettings;

typedef struct {
  char id[64];
  char from[8];
  char to[8];
  char from_name[48];
  char to_name[48];
  char destination[48];
  char operator_name[32];
  char platform[8];
  char dep_platform[8];
  char arr_platform[8];
  int carriages;
  char dep_sched[16];
  char dep_expected[16];
  char dep_status[24];
  int dep_minutes;
  char arr_sched[16];
  char arr_expected[16];
  char arr_status[24];
  int arr_minutes;
} TrainData;

typedef struct {
  char command[24];
  char from[8];
  char to[8];
  char service_id[48];
  char arg_name[48];
  int32_t index;
  int32_t seq;
  bool has_from;
  bool has_to;
  bool has_service;
  bool has_arg_name;
} QueuedMessage;

static QueuedMessage out_queue[MSG_QUEUE_SLOTS];
static int queue_head;
static int queue_count;
static bool outbox_busy;

static RouteData route;
static AppSettings settings;
static TrainData pinned;
static TrainData detail;
static DepartureRow departure_rows[MAX_DEPARTURES];
static int departure_count;
static CallingPointRow calling_point_rows[MAX_CALLING_POINTS];
static int calling_point_count;
static bool departures_loading;
static bool departures_pending;
static int selected_departure;
static int list_tracker;
static ChoiceRow choice_rows[MAX_CHOICES];
static int choice_count;
static int choice_kind;
static Window *choice_window;
static MenuLayer *choice_menu;
static TextLayer *choice_title;
static Window *entry_window;
static TextLayer *entry_title;
static Layer *entry_canvas;
static Window *about_window;
static TextLayer *about_text;
static ScrollLayer *about_scroll;
static char entry_text[24];
static int entry_length;
static int entry_char_index;
static int entry_target;
static bool entry_crs_mode;
static bool pin_requested;

static Window *main_window;
static TextLayer *main_title;
static MenuLayer *main_menu;
static Window *settings_window;
static TextLayer *settings_title;
static MenuLayer *settings_menu;
static Window *departures_window;
static TextLayer *departures_title;
static MenuLayer *departures_menu;
static Window *detail_window;
static TextLayer *detail_title;
static MenuLayer *detail_menu;
static Window *pinned_window;
static TextLayer *pinned_title;
static MenuLayer *pinned_menu;
static AppTimer *pinned_timer;
static int pinned_ticks;

void show_departures_window(void);
void show_pinned_window(void);
static void show_tracker_window(void);
static void show_choice_window(void);
static void show_entry_window(int target, bool crs_mode);
static void show_settings_window(void);
static void show_about_window(void);
static void select_station_code(int target, const char *code, const char *name);
static void request_station_choices(int target);
static void request_journey_list(int kind);
static void request_journey_info(void);

static void copy_text(char *destination, size_t size, const char *source) {
  if (!source) source = "";
  snprintf(destination, size, "%s", source);
}

static const char *tuple_text(DictionaryIterator *iter, uint32_t key) {
  Tuple *tuple = dict_find(iter, key);
  if (!tuple || tuple->type != TUPLE_CSTRING) return "";
  return tuple->value->cstring;
}

static int tuple_integer(DictionaryIterator *iter, uint32_t key, int fallback) {
  Tuple *tuple = dict_find(iter, key);
  if (!tuple) return fallback;
  if (tuple->type == TUPLE_INT) {
    if (tuple->length == 1) return tuple->value->int8;
    if (tuple->length == 2) return tuple->value->int16;
    if (tuple->length == 4) return tuple->value->int32;
  }
  if (tuple->type == TUPLE_UINT) {
    if (tuple->length == 1) return tuple->value->uint8;
    if (tuple->length == 2) return tuple->value->uint16;
    if (tuple->length == 4) return (int)tuple->value->uint32;
  }
  return fallback;
}

static void copy_tuple_text(char *destination, size_t size, DictionaryIterator *iter, uint32_t key) {
  copy_text(destination, size, tuple_text(iter, key));
}

static void queue_msg_ex(const char *command, const char *from, const char *to,
                         const char *service_id, const char *arg_name,
                         int index, int seq) {
  if (!command) return;
  if (queue_count >= MSG_QUEUE_SLOTS) {
    queue_head = (queue_head + 1) % MSG_QUEUE_SLOTS;
    queue_count--;
  }
  int slot = (queue_head + queue_count) % MSG_QUEUE_SLOTS;
  QueuedMessage *message = &out_queue[slot];
  memset(message, 0, sizeof(*message));
  copy_text(message->command, sizeof(message->command), command);
  message->index = index;
  message->seq = seq;
  if (from && from[0]) {
    copy_text(message->from, sizeof(message->from), from);
    message->has_from = true;
  }
  if (to && to[0]) {
    copy_text(message->to, sizeof(message->to), to);
    message->has_to = true;
  }
  if (service_id && service_id[0]) {
    copy_text(message->service_id, sizeof(message->service_id), service_id);
    message->has_service = true;
  }
  if (arg_name && arg_name[0]) {
    copy_text(message->arg_name, sizeof(message->arg_name), arg_name);
    message->has_arg_name = true;
  }
  queue_count++;
}

static void send_next_message(void) {
  if (outbox_busy || queue_count == 0) return;
  DictionaryIterator *iter = NULL;
  if (app_message_outbox_begin(&iter) != APP_MSG_OK) return;
  outbox_busy = true;
  QueuedMessage *message = &out_queue[queue_head];
  dict_write_cstring(iter, MESSAGE_KEY_Command, message->command);
  if (message->has_from) dict_write_cstring(iter, MESSAGE_KEY_ArgFrom, message->from);
  if (message->has_to) dict_write_cstring(iter, MESSAGE_KEY_ArgTo, message->to);
  if (message->has_service) dict_write_cstring(iter, MESSAGE_KEY_ServiceId, message->service_id);
  if (message->has_arg_name) dict_write_cstring(iter, MESSAGE_KEY_ArgName, message->arg_name);
  if (message->index >= 0) dict_write_int32(iter, MESSAGE_KEY_ArgIndex, message->index);
  dict_write_int32(iter, MESSAGE_KEY_ArgSeq, message->seq);
  dict_write_int32(iter, MESSAGE_KEY_SortEtd, settings.sort_expected);
  dict_write_int32(iter, MESSAGE_KEY_Clock12, settings.clock12);
  dict_write_int32(iter, MESSAGE_KEY_DepCount, settings.departure_count);
  dict_write_int32(iter, MESSAGE_KEY_FavCrs, settings.favourites_format);
  if (app_message_outbox_send() != APP_MSG_OK) outbox_busy = false;
}

static void outbox_sent_handler(DictionaryIterator *iterator, void *context) {
  (void)iterator;
  (void)context;
  outbox_busy = false;
  if (queue_count > 0) {
    queue_head = (queue_head + 1) % MSG_QUEUE_SLOTS;
    queue_count--;
  }
  send_next_message();
}

static void save_message_ex(const char *command, const char *from, const char *to,
                            const char *service_id, int index, const char *arg_name, int seq) {
  queue_msg_ex(command, from, to, service_id, arg_name, index, seq);
  send_next_message();
}

static void save_message(const char *command, const char *from, const char *to,
                         const char *service_id, int index) {
  save_message_ex(command, from, to, service_id, index, NULL, -1);
}

static void default_settings(AppSettings *target) {
  memset(target, 0, sizeof(*target));
  target->favourites_format = 2;
  target->departure_count = 10;
}

static void load_persisted(void) {
  memset(&route, 0, sizeof(route));
  memset(&pinned, 0, sizeof(pinned));
  default_settings(&settings);
  int route_size = persist_read_data(PERSIST_ROUTE_KEY, &route, sizeof(route));
  if (route_size != (int)sizeof(route)) memset(&route, 0, sizeof(route));
  int pin_size = persist_read_data(PERSIST_PIN_KEY, &pinned, sizeof(pinned));
  if (pin_size != (int)sizeof(pinned)) {
    memset(&pinned, 0, sizeof(pinned));
    pinned.carriages = CARRIAGE_UNKNOWN;
  }
  int settings_size = persist_read_data(PERSIST_SETTINGS_KEY, &settings, sizeof(settings));
  if (settings_size != (int)sizeof(settings)) default_settings(&settings);
  if (settings.departure_count != 5 && settings.departure_count != 8 &&
      settings.departure_count != 10 && settings.departure_count != 15 &&
      settings.departure_count != 20) {
    settings.departure_count = 10;
  }
  if (settings.favourites_format < 0 || settings.favourites_format > 2) {
    settings.favourites_format = 2;
  }
  if (!pinned.id[0]) pinned.carriages = CARRIAGE_UNKNOWN;
  if (!pinned.id[0]) pinned.dep_minutes = DUE_UNKNOWN;
  if (!pinned.id[0]) pinned.arr_minutes = DUE_UNKNOWN;
}

static void save_settings(void) {
  persist_write_data(PERSIST_SETTINGS_KEY, &settings, sizeof(settings));
}

static void save_route(void) {
  persist_write_data(PERSIST_ROUTE_KEY, &route, sizeof(route));
}

static void save_pinned(void) {
  persist_write_data(PERSIST_PIN_KEY, &pinned, sizeof(pinned));
}

static void clear_pinned(void) {
  memset(&pinned, 0, sizeof(pinned));
  pinned.carriages = CARRIAGE_UNKNOWN;
  pinned.dep_minutes = DUE_UNKNOWN;
  pinned.arr_minutes = DUE_UNKNOWN;
  persist_delete(PERSIST_PIN_KEY);
}

static void style_window(Window *window) {
  window_set_background_color(window, GColorBlack);
}

#define MAX_TIME_BARS 10

typedef struct {
  Window *window;
  TextLayer *layer;
} TimeBar;

static TimeBar time_bars[MAX_TIME_BARS];
static int time_bar_count;

static void update_time_bars(void) {
  time_t now = time(NULL);
  struct tm *local = localtime(&now);
  if (!local) local = gmtime(&now);
  if (!local) return;
  static char text[16];
  if (settings.clock12) {
    int hour = local->tm_hour % 12;
    if (hour == 0) hour = 12;
    snprintf(text, sizeof(text), "%d:%02d%s", hour, local->tm_min,
      local->tm_hour < 12 ? "am" : "pm");
  } else {
    snprintf(text, sizeof(text), "%02d:%02d", local->tm_hour, local->tm_min);
  }
  for (int i = 0; i < time_bar_count; i++) {
    text_layer_set_text(time_bars[i].layer, text);
    layer_mark_dirty(text_layer_get_layer(time_bars[i].layer));
  }
}

static void remove_time_bar(Window *window) {
  for (int i = 0; i < time_bar_count; i++) {
    if (time_bars[i].window == window) {
      if (time_bars[i].layer) text_layer_destroy(time_bars[i].layer);
      for (int j = i; j < time_bar_count - 1; j++) time_bars[j] = time_bars[j + 1];
      time_bar_count--;
      return;
    }
  }
}

static TextLayer *add_time_bar(Window *window) {
  for (int i = 0; i < time_bar_count; i++) {
    if (time_bars[i].window == window) return time_bars[i].layer;
  }
  Layer *root = window_get_root_layer(window);
  GRect bounds = layer_get_bounds(root);
  TextLayer *layer = text_layer_create(GRect(0, 0, bounds.size.w, 18));
  text_layer_set_background_color(layer, GColorBlack);
  text_layer_set_text_color(layer, GColorWhite);
  text_layer_set_font(layer, fonts_get_system_font(FONT_KEY_GOTHIC_14));
  text_layer_set_text_alignment(layer, GTextAlignmentCenter);
  layer_add_child(root, text_layer_get_layer(layer));
  if (time_bar_count < MAX_TIME_BARS) {
    time_bars[time_bar_count].window = window;
    time_bars[time_bar_count].layer = layer;
    time_bar_count++;
  }
  update_time_bars();
  return layer;
}

static void time_tick_handler(struct tm *tick_time, TimeUnits units_changed) {
  (void)tick_time;
  (void)units_changed;
  update_time_bars();
}

static TextLayer *make_title(Window *window, const char *text) {
  style_window(window);
  add_time_bar(window);
  Layer *root = window_get_root_layer(window);
  GRect bounds = layer_get_bounds(root);
  TextLayer *title = text_layer_create(GRect(4, 20, bounds.size.w - 8, 28));
  text_layer_set_background_color(title, GColorBlack);
  text_layer_set_text_color(title, GColorWhite);
  text_layer_set_font(title, fonts_get_system_font(
    settings.large_text ? FONT_KEY_GOTHIC_28_BOLD : FONT_KEY_GOTHIC_24_BOLD));
  text_layer_set_text(title, text);
  layer_add_child(root, text_layer_get_layer(title));
  return title;
}

static MenuLayer *make_menu(Window *window, int top) {
  Layer *root = window_get_root_layer(window);
  GRect bounds = layer_get_bounds(root);
  MenuLayer *menu = menu_layer_create(GRect(0, top, bounds.size.w, bounds.size.h - top));
  menu_layer_set_click_config_onto_window(menu, window);
  menu_layer_set_normal_colors(menu, GColorBlack, GColorWhite);
  menu_layer_set_highlight_colors(menu, GColorWhite, GColorBlack);
  layer_add_child(root, menu_layer_get_layer(menu));
  return menu;
}

static int16_t menu_cell_height(MenuLayer *menu, MenuIndex *index, void *context) {
  (void)menu;
  (void)index;
  (void)context;
  return settings.large_text ? 64 : 46;
}

static void draw_menu_row(GContext *ctx, const Layer *cell, const char *title,
                          const char *subtitle, GColor *color) {
  if (!settings.large_text && !color) {
    menu_cell_basic_draw(ctx, cell, title, subtitle, NULL);
    return;
  }
  GRect bounds = layer_get_bounds(cell);
  int half = bounds.size.h / 2;
  bool highlighted = menu_cell_layer_is_highlighted(cell);
  GColor background_color = highlighted ? GColorWhite : GColorBlack;
  GColor text_color = color ? *color : (highlighted ? GColorBlack : GColorWhite);
  graphics_context_set_fill_color(ctx, background_color);
  graphics_fill_rect(ctx, bounds, 0, GCornerNone);
  graphics_context_set_text_color(ctx, text_color);
  graphics_draw_text(ctx, title,
    fonts_get_system_font(settings.large_text ? FONT_KEY_GOTHIC_28_BOLD : FONT_KEY_GOTHIC_24_BOLD),
    GRect(4, 2, bounds.size.w - 8, half - 2),
    GTextOverflowModeTrailingEllipsis, GTextAlignmentLeft, NULL);
  if (subtitle) {
    graphics_draw_text(ctx, subtitle,
      fonts_get_system_font(settings.large_text ? FONT_KEY_GOTHIC_24 : FONT_KEY_GOTHIC_18),
      GRect(4, half, bounds.size.w - 8, bounds.size.h - half - 4),
      GTextOverflowModeTrailingEllipsis, GTextAlignmentLeft, NULL);
  }
}

static uint16_t main_row_count(MenuLayer *menu, uint16_t section_index, void *context) {
  (void)menu;
  (void)context;
  return 11;
}

static void main_draw_row(GContext *ctx, const Layer *cell, MenuIndex *index, void *context) {
  (void)context;
  const char *title = "";
  const char *subtitle = "";
  switch (index->row) {
    case 0: {
      title = "Pinned";
      static char pinned_subtitle[64];
      copy_text(pinned_subtitle, sizeof(pinned_subtitle),
               pinned.id[0] ? pinned.destination : "No pinned train");
      subtitle = pinned_subtitle;
      break;
    }
    case 1:
      title = "Favourites";
      subtitle = "Saved journeys";
      break;
    case 2:
      title = "Recent";
      subtitle = "Recent journeys";
      break;
    case 3: {
      title = "Start Station";
      static char start_subtitle[64];
      copy_text(start_subtitle, sizeof(start_subtitle), route.from_name[0] ? route.from_name :
               (route.from[0] ? route.from : "Not set"));
      subtitle = start_subtitle;
      break;
    }
    case 4: {
      title = "End Station";
      static char end_subtitle[64];
      copy_text(end_subtitle, sizeof(end_subtitle), route.to_name[0] ? route.to_name :
               (route.to[0] ? route.to : "Not set"));
      subtitle = end_subtitle;
      break;
    }
    case 5:
      title = "Search";
      subtitle = "Trains for this route";
      break;
    case 6:
      title = "Swap";
      subtitle = "Start <-> End";
      break;
    case 7:
      title = "Journey Info";
      subtitle = "Delays and disruption";
      break;
    case 8:
      title = "Past Trains";
      subtitle = "Select a departed train";
      break;
    case 9:
      title = "Settings";
      subtitle = "Display and departures";
      break;
    case 10:
      title = "About";
      subtitle = "UK Rail";
      break;
  }
  draw_menu_row(ctx, cell, title, subtitle, NULL);
}

static void main_select(MenuLayer *menu, MenuIndex *index, void *context) {
  (void)menu;
  (void)context;
  switch (index->row) {
    case 0:
      if (pinned.id[0]) {
        show_pinned_window();
      } else {
        text_layer_set_text(main_title, "No pinned train");
        vibes_short_pulse();
      }
      break;
    case 1:
      request_journey_list(CHOICE_FAVOURITES);
      break;
    case 2:
      request_journey_list(CHOICE_RECENT_JOURNEYS);
      break;
    case 3:
      request_station_choices(0);
      break;
    case 4:
      request_station_choices(1);
      break;
    case 5:
      if (route.from[0] && route.to[0]) {
        show_departures_window();
      } else {
        text_layer_set_text(main_title, "Set a start station");
        vibes_short_pulse();
      }
      break;
    case 6:
      if (route.from[0] && route.to[0]) {
        char from[8], to[8], from_name[48], to_name[48];
        copy_text(from, sizeof(from), route.from);
        copy_text(to, sizeof(to), route.to);
        copy_text(from_name, sizeof(from_name), route.from_name);
        copy_text(to_name, sizeof(to_name), route.to_name);
        copy_text(route.from, sizeof(route.from), to);
        copy_text(route.to, sizeof(route.to), from);
        copy_text(route.from_name, sizeof(route.from_name), to_name);
        copy_text(route.to_name, sizeof(route.to_name), from_name);
        save_route();
        show_departures_window();
      } else {
        text_layer_set_text(main_title, "Set a start station");
        vibes_short_pulse();
      }
      break;
    case 7:
      request_journey_info();
      break;
    case 8:
      show_tracker_window();
      break;
    case 9:
      show_settings_window();
      break;
    case 10:
      show_about_window();
      break;
  }
}

static const MenuLayerCallbacks main_callbacks = {
  .get_num_rows = main_row_count,
  .get_cell_height = menu_cell_height,
  .draw_row = main_draw_row,
  .select_click = main_select,
};

static void main_load(Window *window) {
  main_title = make_title(window, "UK Rail");
  main_menu = make_menu(window, 50);
  menu_layer_set_callbacks(main_menu, NULL, main_callbacks);
}

static void main_unload(Window *window) {
  (void)window;
  remove_time_bar(window);
  text_layer_destroy(main_title);
  menu_layer_destroy(main_menu);
  main_title = NULL;
  main_menu = NULL;
  main_window = NULL;
}

static void show_main_window(void) {
  if (!main_window) {
    main_window = window_create();
    window_set_window_handlers(main_window, (WindowHandlers) {
      .load = main_load,
      .unload = main_unload,
    });
  }
  window_stack_push(main_window, true);
}

static uint16_t departures_row_count(MenuLayer *menu, uint16_t section_index, void *context) {
  (void)menu;
  (void)context;
  return departure_count > 0 ? departure_count : 1;
}

static GColor *departure_row_color(const DepartureRow *row) {
  static GColor color;
  if (!settings.colours) return NULL;
  if (strstr(row->status, "Cancelled")) {
    color = GColorRed;
    return &color;
  }
  if (strncmp(row->status, "Exp ", 4) == 0 ||
      (row->status[0] && strcmp(row->status, "On time") != 0)) {
    color = GColorYellow;
    return &color;
  }
  color = GColorGreen;
  return &color;
}

static void departures_draw_row(GContext *ctx, const Layer *cell, MenuIndex *index, void *context) {
  (void)context;
  if (departures_loading) {
    draw_menu_row(ctx, cell, "Loading...", NULL, NULL);
    return;
  }
  if (departure_count == 0) {
    draw_menu_row(ctx, cell, "No trains found", NULL, NULL);
    return;
  }
  DepartureRow *row = &departure_rows[index->row];
  static char title[64];
  static char subtitle[128];
  format_departure_row(row, title, sizeof(title), subtitle, sizeof(subtitle));
  draw_menu_row(ctx, cell, title, subtitle, departure_row_color(row));
}

static void departures_select(MenuLayer *menu, MenuIndex *index, void *context) {
  (void)menu;
  (void)context;
  if (departure_count == 0) return;
  selected_departure = index->row;
  DepartureRow *row = &departure_rows[selected_departure];
  text_layer_set_text(departures_title, "Loading...");
  save_message_ex("departure_detail", route.from, route.to, row->service_id, selected_departure, NULL, list_tracker);
}

static const MenuLayerCallbacks departures_callbacks = {
  .get_num_rows = departures_row_count,
  .get_cell_height = menu_cell_height,
  .draw_row = departures_draw_row,
  .select_click = departures_select,
};

static void departures_load(Window *window) {
  departures_title = make_title(window, list_tracker ? "Journey tracker" :
    (route.from[0] && route.to[0] ? route.from : "Departures"));
  if (!list_tracker && route.from[0] && route.to[0]) {
    static char route_title[64];
    snprintf(route_title, sizeof(route_title), "%s > %s", route.from, route.to);
    text_layer_set_text(departures_title, route_title);
  }
  departures_menu = make_menu(window, 50);
  menu_layer_set_callbacks(departures_menu, NULL, departures_callbacks);
}

static void departures_unload(Window *window) {
  (void)window;
  remove_time_bar(window);
  text_layer_destroy(departures_title);
  menu_layer_destroy(departures_menu);
  departures_title = NULL;
  departures_menu = NULL;
  departures_window = NULL;
}

static void show_departures_mode(int tracker) {
  list_tracker = tracker;
  departure_count = 0;
  if (departures_menu) menu_layer_reload_data(departures_menu);
  if (departures_title) text_layer_set_text(departures_title, tracker ? "Journey tracker" : "Departures");
  if (!departures_window) {
    departures_window = window_create();
    window_set_window_handlers(departures_window, (WindowHandlers) {
      .load = departures_load,
      .unload = departures_unload,
    });
  }
  window_stack_push(departures_window, true);
  departures_pending = false;
  departures_loading = route.from[0] && route.to[0];
  if (route.from[0] && route.to[0]) {
    save_message_ex(tracker ? "journey_status" : "departures", route.from, route.to,
      NULL, -1, NULL, tracker);
  } else {
    text_layer_set_text(departures_title, "Set a start station");
  }
}

void show_departures_window(void) {
  show_departures_mode(0);
}

static void show_tracker_window(void) {
  show_departures_mode(1);
}

static void request_station_choices(int target) {
  save_message_ex("list_recent_stations", NULL, NULL, NULL, target, NULL, -1);
}

static void request_journey_list(int kind) {
  const char *command = kind == CHOICE_RECENT_JOURNEYS ? "list_recent_journeys" : "list_favourites";
  save_message_ex(command, route.from[0] ? route.from : NULL, route.to[0] ? route.to : NULL,
    NULL, -1, NULL, kind);
}

static void request_journey_info(void) {
  if (route.from[0] && route.to[0]) {
    save_message_ex("journey_info", route.from, route.to, NULL, -1, NULL, -1);
  } else {
    if (main_title) text_layer_set_text(main_title, "Set a start station");
    vibes_short_pulse();
  }
}

static void select_station_code(int target, const char *code, const char *name) {
  if (target == 0) {
    copy_text(route.from, sizeof(route.from), code);
    copy_text(route.from_name, sizeof(route.from_name), name);
  } else {
    copy_text(route.to, sizeof(route.to), code);
    copy_text(route.to_name, sizeof(route.to_name), name);
  }
  save_route();
  if (main_menu) menu_layer_reload_data(main_menu);
  save_message_ex("resolve", code, NULL, NULL, target, name, -1);
  departures_pending = route.from[0] && route.to[0];
}

static void parse_choice_rows(const char *text) {
  static char buffer[MAX_CHOICE_ROWS_TEXT + 1];
  copy_text(buffer, sizeof(buffer), text);
  choice_count = 0;
  char *line = strtok(buffer, "\n");
  while (line && choice_count < MAX_CHOICES) {
    if (choice_row_parse(line, &choice_rows[choice_count])) choice_count++;
    line = strtok(NULL, "\n");
  }
}

static const char *choice_title_text(void) {
  switch (choice_kind) {
    case CHOICE_STATION_FROM: return "Set Start";
    case CHOICE_STATION_TO: return "Set End";
    case CHOICE_RECENT_JOURNEYS: return "Recent";
    case CHOICE_FAVOURITES: return "Favourites";
    case CHOICE_DELETE_FAVOURITES: return "Delete favourite";
    case CHOICE_JOURNEY_INFO: return "Journey info";
    case CHOICE_ABOUT: return "About";
    default: return "Choose";
  }
}

static uint16_t choice_row_count(MenuLayer *menu, uint16_t section_index, void *context) {
  (void)menu;
  (void)section_index;
  (void)context;
  return choice_count > 0 ? choice_count : 1;
}

static void choice_draw_row(GContext *ctx, const Layer *cell, MenuIndex *index, void *context) {
  (void)context;
  if (choice_count == 0) {
    const char *empty = choice_kind == CHOICE_RECENT_JOURNEYS ? "No recent journeys" :
      (choice_kind == CHOICE_STATION_FROM || choice_kind == CHOICE_STATION_TO ?
       "No recent stations" : "No favourite journeys");
    draw_menu_row(ctx, cell, empty, "Choose another option above", NULL);
    return;
  }
  ChoiceRow *row = &choice_rows[index->row];
  draw_menu_row(ctx, cell, row->title, row->subtitle, NULL);
}

static void choice_select(MenuLayer *menu, MenuIndex *index, void *context) {
  (void)menu;
  (void)context;
  if (choice_count == 0) return;
  ChoiceRow *row = &choice_rows[index->row];
  int target = choice_kind == CHOICE_STATION_TO ? 1 : 0;
  if (row->code[0] == '_' && row->code[1] == '_') {
    if (strcmp(row->code, "__pinned") == 0) {
      if (pinned.id[0]) show_pinned_window();
    } else if (strcmp(row->code, "__nearest") == 0) {
      save_message_ex("nearest", NULL, NULL, NULL, target, NULL, -1);
    } else if (strcmp(row->code, "__search") == 0) {
      show_entry_window(target, false);
    } else if (strcmp(row->code, "__crs") == 0) {
      show_entry_window(target, true);
    } else if (strcmp(row->code, "__save") == 0) {
      if (route.from[0] && route.to[0]) {
        save_message_ex("save_favourite", route.from, route.to, NULL, -1, NULL, -1);
      }
    } else if (strcmp(row->code, "__delete") == 0) {
      request_journey_list(CHOICE_DELETE_FAVOURITES);
    }
    return;
  }
  if (choice_kind == CHOICE_STATION_FROM || choice_kind == CHOICE_STATION_TO) {
    select_station_code(target, row->code, row->name[0] ? row->name : row->title);
    return;
  }
  if (choice_kind == CHOICE_DELETE_FAVOURITES) {
    save_message_ex("delete_favourite", row->code, row->code2, NULL, -1, NULL, -1);
    return;
  }
  if (choice_kind != CHOICE_RECENT_JOURNEYS && choice_kind != CHOICE_FAVOURITES) return;
  copy_text(route.from, sizeof(route.from), row->code);
  copy_text(route.to, sizeof(route.to), row->code2);
  copy_text(route.from_name, sizeof(route.from_name), row->name[0] ? row->name : row->code);
  copy_text(route.to_name, sizeof(route.to_name), row->name2[0] ? row->name2 : row->code2);
  save_route();
  if (main_menu) menu_layer_reload_data(main_menu);
  show_departures_window();
}

static const MenuLayerCallbacks choice_callbacks = {
  .get_num_rows = choice_row_count,
  .get_cell_height = menu_cell_height,
  .draw_row = choice_draw_row,
  .select_click = choice_select,
};

static void choice_load(Window *window) {
  choice_title = make_title(window, choice_title_text());
  choice_menu = make_menu(window, 50);
  menu_layer_set_callbacks(choice_menu, NULL, choice_callbacks);
}

static void choice_unload(Window *window) {
  (void)window;
  remove_time_bar(window);
  text_layer_destroy(choice_title);
  menu_layer_destroy(choice_menu);
  choice_title = NULL;
  choice_menu = NULL;
  choice_window = NULL;
}

static void show_choice_window(void) {
  if (!choice_window) {
    choice_window = window_create();
    window_set_window_handlers(choice_window, (WindowHandlers) {
      .load = choice_load,
      .unload = choice_unload,
    });
  }
  window_stack_push(choice_window, true);
}

static int settings_value(int row) {
  switch (row) {
    case 0: return settings.large_text;
    case 1: return settings.sort_expected;
    case 2: return settings.favourites_format;
    case 3: return settings.clock12;
    case 4: return settings.departure_count;
    case 5: return settings.colours;
    default: return 0;
  }
}

static void update_setting_value(int row, int value) {
  switch (row) {
    case 0: settings.large_text = value; break;
    case 1: settings.sort_expected = value; break;
    case 2: settings.favourites_format = value; break;
    case 3: settings.clock12 = value; break;
    case 4: settings.departure_count = value; break;
    case 5: settings.colours = value; break;
  }
}

static uint16_t settings_row_count(MenuLayer *menu, uint16_t section_index, void *context) {
  (void)menu;
  (void)section_index;
  (void)context;
  return 6;
}

static void settings_draw_row(GContext *ctx, const Layer *cell, MenuIndex *index, void *context) {
  (void)context;
  const char *titles[] = {
    "Large text", "Sort trains by", "Favourites show", "Clock", "Departures", "Colours"
  };
  int row = index->row < 6 ? index->row : 0;
  int setting = row == 0 ? SETTINGS_LARGE_TEXT :
    row == 1 ? SETTINGS_SORT :
    row == 2 ? SETTINGS_FAVOURITES :
    row == 3 ? SETTINGS_CLOCK :
    row == 4 ? SETTINGS_DEPARTURES : SETTINGS_COLOURS;
  draw_menu_row(ctx, cell, titles[row], settings_value_text(setting, settings_value(row)), NULL);
}

static void settings_select(MenuLayer *menu, MenuIndex *index, void *context) {
  (void)menu;
  (void)context;
  if (index->row >= 6) return;
  int setting = index->row == 0 ? SETTINGS_LARGE_TEXT :
    index->row == 1 ? SETTINGS_SORT :
    index->row == 2 ? SETTINGS_FAVOURITES :
    index->row == 3 ? SETTINGS_CLOCK :
    index->row == 4 ? SETTINGS_DEPARTURES : SETTINGS_COLOURS;
  update_setting_value(index->row, settings_next_value(setting, settings_value(index->row)));
  save_settings();
  update_time_bars();
  if (settings_menu) menu_layer_reload_data(settings_menu);
  vibes_short_pulse();
}

static const MenuLayerCallbacks settings_callbacks = {
  .get_num_rows = settings_row_count,
  .get_cell_height = menu_cell_height,
  .draw_row = settings_draw_row,
  .select_click = settings_select,
};

static void settings_load(Window *window) {
  settings_title = make_title(window, "Settings");
  settings_menu = make_menu(window, 50);
  menu_layer_set_callbacks(settings_menu, NULL, settings_callbacks);
}

static void settings_unload(Window *window) {
  (void)window;
  remove_time_bar(window);
  text_layer_destroy(settings_title);
  menu_layer_destroy(settings_menu);
  settings_title = NULL;
  settings_menu = NULL;
  settings_window = NULL;
}

static void show_settings_window(void) {
  if (!settings_window) {
    settings_window = window_create();
    window_set_window_handlers(settings_window, (WindowHandlers) {
      .load = settings_load,
      .unload = settings_unload,
    });
  }
  window_stack_push(settings_window, true);
}

static const char ABOUT_TEXT[] =
  "UK Rail\nVersion " APP_VERSION "\n\n"
  "Live UK train departures from National Rail (Darwin / LDBWS).\n\n"
  "Works with no sign-up through the UK Trains server. You can add your own "
  "free key from raildata.org.uk in Settings.\n\n"
  "Departures data: National Rail Enquiries (Darwin). Provided as-is; check "
  "before you travel.\n\n"
  "Station data: davwheat/uk-railway-stations, ODbL.\n\n"
  "Large-text font: Fira Sans Condensed, (c) The Mozilla Foundation, SIL Open "
  "Font License 1.1.\n\n"
  "Train icon by Icons8 (icons8.com).\n\n"
  "By Ben Gill\nCo-developed with Claude (claude.ai)";

static void about_load(Window *window) {
  style_window(window);
  add_time_bar(window);
  Layer *root = window_get_root_layer(window);
  GRect bounds = layer_get_bounds(root);
  GFont font = fonts_get_system_font(FONT_KEY_GOTHIC_14);
  int width = bounds.size.w - 16;
  GSize size = graphics_text_layout_get_content_size(ABOUT_TEXT, font,
    GRect(0, 0, width, 2000), GTextOverflowModeWordWrap, GTextAlignmentLeft);
  int content_height = size.h > 0 ? size.h : 400;
  about_scroll = scroll_layer_create(GRect(0, 18, bounds.size.w, bounds.size.h - 18));
  about_text = text_layer_create(GRect(8, 8, width, content_height));
  text_layer_set_background_color(about_text, GColorBlack);
  text_layer_set_text_color(about_text, GColorWhite);
  text_layer_set_font(about_text, font);
  text_layer_set_overflow_mode(about_text, GTextOverflowModeWordWrap);
  text_layer_set_text_alignment(about_text, GTextAlignmentLeft);
  text_layer_set_text(about_text, ABOUT_TEXT);
  scroll_layer_set_content_size(about_scroll, GSize(bounds.size.w, content_height + 16));
  scroll_layer_add_child(about_scroll, text_layer_get_layer(about_text));
  scroll_layer_set_click_config_onto_window(about_scroll, window);
  layer_add_child(root, scroll_layer_get_layer(about_scroll));
}

static void about_unload(Window *window) {
  (void)window;
  remove_time_bar(window);
  if (about_text) text_layer_destroy(about_text);
  if (about_scroll) scroll_layer_destroy(about_scroll);
  about_text = NULL;
  about_scroll = NULL;
  about_window = NULL;
}

static void show_about_window(void) {
  if (!about_window) {
    about_window = window_create();
    window_set_window_handlers(about_window, (WindowHandlers) {
      .load = about_load,
      .unload = about_unload,
    });
  }
  window_stack_push(about_window, true);
}

static void entry_draw_tile(GContext *ctx, GRect box, char character, bool active) {
  if (active) {
    graphics_context_set_fill_color(ctx, GColorWhite);
    graphics_fill_rect(ctx, box, 4, GCornerNone);
  }
  graphics_context_set_stroke_color(ctx, GColorWhite);
  if (!active) graphics_draw_rect(ctx, box);
  graphics_context_set_text_color(ctx, active ? GColorBlack : GColorWhite);
  char text[2] = {character, '\0'};
  GFont font = fonts_get_system_font(FONT_KEY_BITHAM_30_BLACK);
  GSize size = graphics_text_layout_get_content_size(text, font, box,
    GTextOverflowModeTrailingEllipsis, GTextAlignmentCenter);
  int height = size.h < box.size.h ? size.h : box.size.h;
  int top = box.origin.y + (box.size.h - height) / 2;
  graphics_draw_text(ctx, text, font,
    GRect(box.origin.x, top, box.size.w, height),
    GTextOverflowModeTrailingEllipsis, GTextAlignmentCenter, NULL);
}

static void entry_draw_hints(GContext *ctx, GRect bounds, const char *hint) {
  graphics_context_set_text_color(ctx, GColorWhite);
  graphics_draw_text(ctx, hint, fonts_get_system_font(FONT_KEY_GOTHIC_14),
    GRect(4, bounds.size.h - 24, bounds.size.w - 8, 20),
    GTextOverflowModeTrailingEllipsis, GTextAlignmentCenter, NULL);
}

static void entry_canvas_update(Layer *layer, GContext *ctx) {
  GRect bounds = layer_get_bounds(layer);
  graphics_context_set_fill_color(ctx, GColorBlack);
  graphics_fill_rect(ctx, bounds, 0, GCornerNone);
  if (entry_crs_mode) {
    const int tile = 40;
    const int gap = 6;
    const int total = 3 * tile + 2 * gap;
    const int x = (bounds.size.w - total) / 2;
    const int y = (bounds.size.h - 48) / 2;
    for (int i = 0; i < 3; i++) {
      char character = '_';
      if (i < entry_length) character = entry_text[i];
      else if (i == entry_length) character = ENTRY_CHARSET[entry_char_index];
      entry_draw_tile(ctx, GRect(x + i * (tile + gap), y, tile, tile), character,
        i == entry_length);
    }
    entry_draw_hints(ctx, bounds, "UP/DOWN  SELECT next");
  } else {
    char display[24];
    copy_text(display, sizeof(display), entry_text[0] ? entry_text : "_");
    graphics_context_set_text_color(ctx, GColorWhite);
    graphics_draw_text(ctx, display, fonts_get_system_font(FONT_KEY_GOTHIC_28_BOLD),
      GRect(4, bounds.size.h / 2 - 20, bounds.size.w - 8, 34),
      GTextOverflowModeTrailingEllipsis, GTextAlignmentCenter, NULL);
    entry_draw_hints(ctx, bounds, "Up/Down, then Select");
  }
}

static void entry_update(void) {
  if (entry_canvas) layer_mark_dirty(entry_canvas);
}

static void entry_submit(void) {
  if (entry_crs_mode) {
    if (entry_length != 3) return;
    char code[4];
    int target = entry_target;
    copy_text(code, sizeof(code), entry_text);
    if (entry_window) window_stack_pop(true);
    select_station_code(target, code, code);
  } else {
    if (entry_length == 0) return;
    save_message_ex("search", NULL, NULL, NULL, entry_target, entry_text, -1);
    if (entry_window) window_stack_pop(true);
  }
}

static void entry_select_click(ClickRecognizerRef recognizer, void *context) {
  (void)recognizer;
  (void)context;
  char selected = ENTRY_CHARSET[entry_char_index];
  if (selected == '<') {
    if (entry_length > 0) entry_text[--entry_length] = '\0';
  } else if (selected == '#') {
    if (!entry_crs_mode) entry_submit();
    return;
  } else if (entry_length < (entry_crs_mode ? 3 : (int)sizeof(entry_text) - 1)) {
    entry_text[entry_length++] = selected;
    entry_text[entry_length] = '\0';
    if (entry_crs_mode && entry_length == 3) {
      entry_submit();
      return;
    }
  }
  entry_update();
}

static void entry_up_click(ClickRecognizerRef recognizer, void *context) {
  (void)recognizer;
  (void)context;
  int count = strlen(ENTRY_CHARSET);
  entry_char_index = (entry_char_index + count - 1) % count;
  entry_update();
}

static void entry_down_click(ClickRecognizerRef recognizer, void *context) {
  (void)recognizer;
  (void)context;
  int count = strlen(ENTRY_CHARSET);
  entry_char_index = (entry_char_index + 1) % count;
  entry_update();
}

static void entry_back_click(ClickRecognizerRef recognizer, void *context) {
  (void)recognizer;
  (void)context;
  window_stack_pop(true);
}

static void entry_click_config(void *context) {
  (void)context;
  window_single_click_subscribe(BUTTON_ID_UP, entry_up_click);
  window_single_click_subscribe(BUTTON_ID_DOWN, entry_down_click);
  window_single_click_subscribe(BUTTON_ID_SELECT, entry_select_click);
  window_single_click_subscribe(BUTTON_ID_BACK, entry_back_click);
}

static void entry_load(Window *window) {
  const char *title = entry_crs_mode ? "3 Letter CRS Code" : "Find by name";
  entry_title = make_title(window, title);
  text_layer_set_text_alignment(entry_title, GTextAlignmentCenter);
  Layer *root = window_get_root_layer(window);
  GRect bounds = layer_get_bounds(root);
  entry_canvas = layer_create(GRect(0, 48, bounds.size.w, bounds.size.h - 48));
  layer_set_update_proc(entry_canvas, entry_canvas_update);
  layer_add_child(root, entry_canvas);
  entry_update();
}

static void entry_unload(Window *window) {
  (void)window;
  remove_time_bar(window);
  text_layer_destroy(entry_title);
  layer_destroy(entry_canvas);
  entry_title = NULL;
  entry_canvas = NULL;
  entry_window = NULL;
}

static void show_entry_window(int target, bool crs_mode) {
  entry_target = target;
  entry_crs_mode = crs_mode;
  entry_length = 0;
  entry_text[0] = '\0';
  entry_char_index = 0;
  if (!entry_window) {
    entry_window = window_create();
    window_set_window_handlers(entry_window, (WindowHandlers) {
      .load = entry_load,
      .unload = entry_unload,
    });
    window_set_click_config_provider(entry_window, entry_click_config);
  }
  window_stack_push(entry_window, true);
}

static uint16_t detail_row_count(MenuLayer *menu, uint16_t section_index, void *context) {
  (void)menu;
  (void)context;
  return 4 + calling_point_count;
}

static void detail_draw_row(GContext *ctx, const Layer *cell, MenuIndex *index, void *context) {
  (void)context;
  static char title[64];
  static char subtitle[128];
  static char due[64];
  if (index->row == 0) {
    draw_menu_row(ctx, cell, "Pin this train", "Track start and end times", NULL);
    return;
  }
  if (index->row == 3) {
    format_carriages(subtitle, sizeof(subtitle), detail.carriages);
    draw_menu_row(ctx, cell, "Carriages", subtitle, NULL);
    return;
  }
  if (index->row >= 4) {
    int call_index = index->row - 4;
    if (call_index >= calling_point_count) return;
    CallingPointRow *call = &calling_point_rows[call_index];
    if (call->name[0]) {
      snprintf(title, sizeof(title), "%s %s", call->crs, call->name);
    } else {
      snprintf(title, sizeof(title), "%s", call->crs);
    }
    snprintf(subtitle, sizeof(subtitle), "Sch %s  Est %s",
      call->scheduled[0] ? call->scheduled : "--:--",
      call->estimated[0] ? call->estimated : "--:--");
    draw_menu_row(ctx, cell, title, subtitle, NULL);
    return;
  }
  bool arrival = index->row == 2;
  const char *code = arrival ? detail.to : detail.from;
  const char *expected = arrival ? detail.arr_expected : detail.dep_expected;
  int minutes = arrival ? detail.arr_minutes : detail.dep_minutes;
  snprintf(title, sizeof(title), "%s %s", arrival ? "End" : "Start", code);
  format_due(due, sizeof(due), minutes, arrival);
  snprintf(subtitle, sizeof(subtitle), "%s | %s", expected[0] ? expected : "--:--", due);
  draw_menu_row(ctx, cell, title, subtitle, NULL);
}

static void detail_select(MenuLayer *menu, MenuIndex *index, void *context) {
  (void)menu;
  (void)context;
  if (index->row != 0 || !detail.id[0]) return;
  pin_requested = true;
  text_layer_set_text(detail_title, "Pinning train...");
  save_message("pin", detail.from, detail.to, detail.id, -1);
}

static const MenuLayerCallbacks detail_callbacks = {
  .get_num_rows = detail_row_count,
  .get_cell_height = menu_cell_height,
  .draw_row = detail_draw_row,
  .select_click = detail_select,
};

static void detail_load(Window *window) {
  detail_title = make_title(window, detail.destination[0] ? detail.destination : "Train detail");
  detail_menu = make_menu(window, 50);
  menu_layer_set_callbacks(detail_menu, NULL, detail_callbacks);
}

static void detail_unload(Window *window) {
  (void)window;
  remove_time_bar(window);
  text_layer_destroy(detail_title);
  menu_layer_destroy(detail_menu);
  detail_title = NULL;
  detail_menu = NULL;
  detail_window = NULL;
}

static void show_detail_window(void) {
  if (detail_window) return;
  detail_window = window_create();
  window_set_window_handlers(detail_window, (WindowHandlers) {
    .load = detail_load,
    .unload = detail_unload,
  });
  window_stack_push(detail_window, true);
}

static void update_pinned_countdowns(void) {
  time_t now = time(NULL);
  struct tm *local = localtime(&now);
  int now_minutes = local ? local->tm_hour * 60 + local->tm_min : -1;
  pinned.dep_minutes = minutes_until_c(pinned.dep_expected, now_minutes);
  pinned.arr_minutes = minutes_until_c(pinned.arr_expected, now_minutes);
}

static void pinned_tick(void *data) {
  (void)data;
  if (!pinned_window) return;
  update_pinned_countdowns();
  if (pinned_menu) menu_layer_reload_data(pinned_menu);
  pinned_ticks++;
  if (pinned_ticks % 5 == 0 && window_stack_get_top_window() == pinned_window && pinned.id[0]) {
    save_message("refresh_pin", pinned.from, pinned.to, pinned.id, -1);
  }
  pinned_timer = app_timer_register(60000, pinned_tick, NULL);
}

static uint16_t pinned_row_count(MenuLayer *menu, uint16_t section_index, void *context) {
  (void)menu;
  (void)context;
  return 5;
}

static void pinned_draw_row(GContext *ctx, const Layer *cell, MenuIndex *index, void *context) {
  (void)context;
  static char title[64];
  static char subtitle[128];
  static char due[64];
  if (index->row == 0 || index->row == 1) {
    bool arrival = index->row == 1;
    const char *code = arrival ? pinned.to : pinned.from;
    const char *expected = arrival ? pinned.arr_expected : pinned.dep_expected;
    int minutes = arrival ? pinned.arr_minutes : pinned.dep_minutes;
    snprintf(title, sizeof(title), "%s %s", arrival ? "End" : "Start", code);
    format_due(due, sizeof(due), minutes, arrival);
    snprintf(subtitle, sizeof(subtitle), "%s | %s", expected[0] ? expected : "--:--", due);
    draw_menu_row(ctx, cell, title, subtitle, NULL);
  } else if (index->row == 2) {
    format_carriages(subtitle, sizeof(subtitle), pinned.carriages);
    draw_menu_row(ctx, cell, "Carriages", subtitle, NULL);
  } else if (index->row == 3) {
    draw_menu_row(ctx, cell, "Refresh", "Fetch latest National Rail times", NULL);
  } else {
    draw_menu_row(ctx, cell, "Unpin train", pinned.destination, NULL);
  }
}

static void pinned_select(MenuLayer *menu, MenuIndex *index, void *context) {
  (void)menu;
  (void)context;
  if (!pinned.id[0]) return;
  if (index->row == 4) {
    save_message("unpin", pinned.from, pinned.to, pinned.id, -1);
  } else if (index->row == 3) {
    text_layer_set_text(pinned_title, "Refreshing...");
    save_message("refresh_pin", pinned.from, pinned.to, pinned.id, -1);
  }
}

static const MenuLayerCallbacks pinned_callbacks = {
  .get_num_rows = pinned_row_count,
  .get_cell_height = menu_cell_height,
  .draw_row = pinned_draw_row,
  .select_click = pinned_select,
};

static void pinned_load(Window *window) {
  pinned_title = make_title(window, pinned.destination[0] ? pinned.destination : "Pinned train");
  pinned_menu = make_menu(window, 50);
  menu_layer_set_callbacks(pinned_menu, NULL, pinned_callbacks);
  update_pinned_countdowns();
  pinned_ticks = 0;
  pinned_timer = app_timer_register(60000, pinned_tick, NULL);
}

static void pinned_unload(Window *window) {
  (void)window;
  remove_time_bar(window);
  if (pinned_timer) {
    app_timer_cancel(pinned_timer);
    pinned_timer = NULL;
  }
  text_layer_destroy(pinned_title);
  menu_layer_destroy(pinned_menu);
  pinned_title = NULL;
  pinned_menu = NULL;
  pinned_window = NULL;
}

void show_pinned_window(void) {
  if (!pinned_window) {
    pinned_window = window_create();
    window_set_window_handlers(pinned_window, (WindowHandlers) {
      .load = pinned_load,
      .unload = pinned_unload,
    });
  }
  window_stack_push(pinned_window, true);
  if (pinned.id[0]) save_message("refresh_pin", pinned.from, pinned.to, pinned.id, -1);
}

static void parse_calling_points(const char *text) {
  static char buffer[MAX_ROWS_TEXT + 1];
  copy_text(buffer, sizeof(buffer), text);
  calling_point_count = 0;
  char *line = strtok(buffer, "\n");
  while (line && calling_point_count < MAX_CALLING_POINTS) {
    if (calling_point_row_parse(line, &calling_point_rows[calling_point_count])) {
      calling_point_count++;
    }
    line = strtok(NULL, "\n");
  }
}

static void parse_departure_rows(const char *text) {
  static char buffer[MAX_ROWS_TEXT + 1];
  copy_text(buffer, sizeof(buffer), text);
  departure_count = 0;
  char *line = strtok(buffer, "\n");
  while (line && departure_count < MAX_DEPARTURES) {
    if (departure_row_parse(line, &departure_rows[departure_count])) departure_count++;
    line = strtok(NULL, "\n");
  }
}

static void train_from_message(TrainData *train, DictionaryIterator *iter) {
  memset(train, 0, sizeof(*train));
  train->carriages = CARRIAGE_UNKNOWN;
  copy_tuple_text(train->id, sizeof(train->id), iter, MESSAGE_KEY_ServiceId);
  copy_tuple_text(train->from, sizeof(train->from), iter, MESSAGE_KEY_FromCode);
  copy_tuple_text(train->to, sizeof(train->to), iter, MESSAGE_KEY_ToCode);
  copy_tuple_text(train->from_name, sizeof(train->from_name), iter, MESSAGE_KEY_FromName);
  copy_tuple_text(train->to_name, sizeof(train->to_name), iter, MESSAGE_KEY_ToName);
  copy_tuple_text(train->destination, sizeof(train->destination), iter, MESSAGE_KEY_Destination);
  copy_tuple_text(train->operator_name, sizeof(train->operator_name), iter, MESSAGE_KEY_Operator);
  copy_tuple_text(train->platform, sizeof(train->platform), iter, MESSAGE_KEY_Platform);
  copy_tuple_text(train->dep_platform, sizeof(train->dep_platform), iter, MESSAGE_KEY_DepPlatform);
  copy_tuple_text(train->arr_platform, sizeof(train->arr_platform), iter, MESSAGE_KEY_ArrPlatform);
  if (!train->dep_platform[0]) copy_text(train->dep_platform, sizeof(train->dep_platform), train->platform);
  copy_tuple_text(train->dep_sched, sizeof(train->dep_sched), iter, MESSAGE_KEY_DepSched);
  copy_tuple_text(train->dep_expected, sizeof(train->dep_expected), iter, MESSAGE_KEY_DepExpected);
  copy_tuple_text(train->dep_status, sizeof(train->dep_status), iter, MESSAGE_KEY_DepStatus);
  copy_tuple_text(train->arr_sched, sizeof(train->arr_sched), iter, MESSAGE_KEY_ArrSched);
  copy_tuple_text(train->arr_expected, sizeof(train->arr_expected), iter, MESSAGE_KEY_ArrExpected);
  copy_tuple_text(train->arr_status, sizeof(train->arr_status), iter, MESSAGE_KEY_ArrStatus);
  train->dep_minutes = tuple_integer(iter, MESSAGE_KEY_DepCountdown, DUE_UNKNOWN);
  train->arr_minutes = tuple_integer(iter, MESSAGE_KEY_ArrCountdown, DUE_UNKNOWN);
  train->carriages = tuple_integer(iter, MESSAGE_KEY_Carriages, CARRIAGE_UNKNOWN);
}

static void route_from_message(DictionaryIterator *iter) {
  copy_tuple_text(route.from, sizeof(route.from), iter, MESSAGE_KEY_FromCode);
  copy_tuple_text(route.to, sizeof(route.to), iter, MESSAGE_KEY_ToCode);
  copy_tuple_text(route.from_name, sizeof(route.from_name), iter, MESSAGE_KEY_FromName);
  copy_tuple_text(route.to_name, sizeof(route.to_name), iter, MESSAGE_KEY_ToName);
  save_route();
  if (main_menu) menu_layer_reload_data(main_menu);
}

static TextLayer *active_title(void) {
  Window *top = window_stack_get_top_window();
  if (top == main_window) return main_title;
  if (top == settings_window) return settings_title;
  if (top == departures_window) return departures_title;
  if (top == detail_window) return detail_title;
  if (top == pinned_window) return pinned_title;
  if (top == choice_window) return choice_title;
  if (top == entry_window) return entry_title;
  return NULL;
}

static void inbox_received(DictionaryIterator *iter, void *context) {
  (void)context;
  const char *command = tuple_text(iter, MESSAGE_KEY_Command);
  if (!command[0]) {
    // Clay sends the individual settings keys when the local config page closes.
    if (dict_find(iter, MESSAGE_KEY_FromCode) && dict_find(iter, MESSAGE_KEY_ToCode)) {
      route_from_message(iter);
      if (departures_window) {
        departures_loading = true;
        save_message("departures", route.from, route.to, NULL, -1);
      }
    }
    return;
  }
  if (!command[0]) return;

  if (strcmp(command, "departures") == 0) {
    departures_loading = false;
    list_tracker = tuple_integer(iter, MESSAGE_KEY_ArgSeq, 0);
    parse_departure_rows(tuple_text(iter, MESSAGE_KEY_Rows));
    if (departures_menu) {
      menu_layer_reload_data(departures_menu);
      text_layer_set_text(departures_title, list_tracker ? "Journey tracker" :
        (route.from[0] && route.to[0] ? route.from : "Departures"));
    }
  } else if (strcmp(command, "choices") == 0) {
    choice_kind = tuple_integer(iter, MESSAGE_KEY_ArgSeq, CHOICE_FAVOURITES);
    parse_choice_rows(tuple_text(iter, MESSAGE_KEY_Rows));
    if (choice_menu) {
      menu_layer_reload_data(choice_menu);
      text_layer_set_text(choice_title, choice_title_text());
    } else {
      show_choice_window();
    }
  } else if (strcmp(command, "station_resolved") == 0) {
    int target = tuple_integer(iter, MESSAGE_KEY_ArgIndex, 0);
    const char *name = tuple_text(iter, MESSAGE_KEY_ResolvedName);
    if (target == 0) copy_text(route.from_name, sizeof(route.from_name), name);
    else copy_text(route.to_name, sizeof(route.to_name), name);
    save_route();
    if (main_menu) menu_layer_reload_data(main_menu);
    if (departures_pending) {
      departures_pending = false;
      show_departures_window();
    }
  } else if (strcmp(command, "notice") == 0) {
    TextLayer *title = active_title();
    if (title) text_layer_set_text(title, tuple_text(iter, MESSAGE_KEY_ErrorText));
    vibes_short_pulse();
  } else if (strcmp(command, "detail") == 0) {
    train_from_message(&detail, iter);
    parse_calling_points(tuple_text(iter, MESSAGE_KEY_Calls));
    if (detail_window) {
      menu_layer_reload_data(detail_menu);
      text_layer_set_text(detail_title, detail.destination);
    } else {
      show_detail_window();
    }
  } else if (strcmp(command, "pinned") == 0) {
    train_from_message(&pinned, iter);
    save_pinned();
    if (pin_requested && detail_window) window_stack_remove(detail_window, true);
    pin_requested = false;
    if (pinned_window) {
      update_pinned_countdowns();
      menu_layer_reload_data(pinned_menu);
      text_layer_set_text(pinned_title, pinned.destination);
    } else {
      show_pinned_window();
    }
  } else if (strcmp(command, "unpinned") == 0) {
    clear_pinned();
    if (pinned_window) window_stack_pop(true);
    if (main_menu) menu_layer_reload_data(main_menu);
  } else if (strcmp(command, "route") == 0) {
    route_from_message(iter);
    if (departures_window) {
      text_layer_set_text(departures_title, route.from);
      departures_loading = true;
      save_message("departures", route.from, route.to, NULL, -1);
    }
  } else if (strcmp(command, "platform_alert") == 0) {
    TextLayer *title = active_title();
    if (title) text_layer_set_text(title, tuple_text(iter, MESSAGE_KEY_ErrorText));
    vibes_long_pulse();
  } else if (strcmp(command, "error") == 0) {
    pin_requested = false;
    departures_loading = false;
    TextLayer *title = active_title();
    if (title) text_layer_set_text(title, tuple_text(iter, MESSAGE_KEY_ErrorText));
    vibes_short_pulse();
  }
}

static void inbox_dropped(AppMessageResult reason, void *context) {
  (void)context;
  APP_LOG(APP_LOG_LEVEL_ERROR, "UK Rail inbox dropped: %d", (int)reason);
}

static void outbox_failed(DictionaryIterator *iter, AppMessageResult reason, void *context) {
  (void)iter;
  (void)context;
  outbox_busy = false;
  if (main_title) text_layer_set_text(main_title, "No response. Try again.");
  APP_LOG(APP_LOG_LEVEL_ERROR, "UK Rail outbox failed: %d", (int)reason);
}

static void app_init(void) {
  load_persisted();
  app_message_open(4096, 512);
  app_message_register_inbox_received(inbox_received);
  app_message_register_inbox_dropped(inbox_dropped);
  app_message_register_outbox_sent(outbox_sent_handler);
  app_message_register_outbox_failed(outbox_failed);
  tick_timer_service_subscribe(MINUTE_UNIT, time_tick_handler);
  show_main_window();
}

static void app_deinit(void) {
  tick_timer_service_unsubscribe();
  if (main_window) window_destroy(main_window);
  if (settings_window) window_destroy(settings_window);
  if (departures_window) window_destroy(departures_window);
  if (detail_window) window_destroy(detail_window);
  if (pinned_window) window_destroy(pinned_window);
  if (choice_window) window_destroy(choice_window);
  if (entry_window) window_destroy(entry_window);
  if (about_window) window_destroy(about_window);
}

int main(void) {
  app_init();
  app_event_loop();
  app_deinit();
  return 0;
}
