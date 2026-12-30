#include "presentation.h"

#include <stdio.h>
#include <string.h>

void format_due(char *buffer, size_t size, int minutes, bool arrival) {
  (void)arrival;
  if (minutes == DUE_UNKNOWN) {
    snprintf(buffer, size, "--");
  } else {
    snprintf(buffer, size, "%d", minutes);
  }
}

void format_carriages(char *buffer, size_t size, int carriages) {
  if (carriages == CARRIAGE_UNKNOWN) {
    snprintf(buffer, size, "--");
  } else {
    snprintf(buffer, size, "%d", carriages);
  }
}

static bool next_field(char **cursor, char *destination, size_t size) {
  if (!cursor || !*cursor) return false;
  char *start = *cursor;
  char *tab = strchr(start, '\t');
  size_t length = tab ? (size_t)(tab - start) : strlen(start);
  if (length >= size) return false;
  memcpy(destination, start, length);
  destination[length] = '\0';
  *cursor = tab ? tab + 1 : NULL;
  return true;
}

bool departure_row_parse(char *line, DepartureRow *row) {
  char *cursor = line;
  if (!next_field(&cursor, row->time, sizeof(row->time)) ||
      !next_field(&cursor, row->destination, sizeof(row->destination)) ||
      !next_field(&cursor, row->status, sizeof(row->status)) ||
      !next_field(&cursor, row->service_id, sizeof(row->service_id)) ||
      !next_field(&cursor, row->platform, sizeof(row->platform))) {
    return false;
  }
  return cursor == NULL;
}

bool choice_row_parse(char *line, ChoiceRow *row) {
  char *cursor = line;
  return next_field(&cursor, row->title, sizeof(row->title)) &&
    next_field(&cursor, row->subtitle, sizeof(row->subtitle)) &&
    next_field(&cursor, row->code, sizeof(row->code)) &&
    next_field(&cursor, row->code2, sizeof(row->code2)) &&
    next_field(&cursor, row->name, sizeof(row->name)) &&
    next_field(&cursor, row->name2, sizeof(row->name2)) &&
    cursor == NULL;
}

static bool parse_hhmm(const char *value, int *minutes) {
  if (!value || strlen(value) != 5 || value[2] != ':' ||
      value[0] < '0' || value[0] > '9' || value[1] < '0' || value[1] > '9' ||
      value[3] < '0' || value[3] > '9' || value[4] < '0' || value[4] > '9') {
    return false;
  }
  int hour = (value[0] - '0') * 10 + value[1] - '0';
  int minute = (value[3] - '0') * 10 + value[4] - '0';
  if (hour > 23 || minute > 59) return false;
  *minutes = hour * 60 + minute;
  return true;
}

bool calling_point_row_parse(char *line, CallingPointRow *row) {
  char *cursor = line;
  return next_field(&cursor, row->crs, sizeof(row->crs)) &&
    next_field(&cursor, row->name, sizeof(row->name)) &&
    next_field(&cursor, row->scheduled, sizeof(row->scheduled)) &&
    next_field(&cursor, row->estimated, sizeof(row->estimated)) &&
    cursor == NULL;
}

const char *settings_value_text(int setting, int value) {
  static char result[24];
  switch (setting) {
    case SETTINGS_LARGE_TEXT:
    case SETTINGS_COLOURS:
      return value ? "On" : "Off";
    case SETTINGS_SORT:
      return value ? "Expected time" : "Scheduled time";
    case SETTINGS_FAVOURITES:
      if (value == 0) return "Name";
      if (value == 1) return "CRS";
      return "CRS + name";
    case SETTINGS_CLOCK:
      return value ? "12 hour (am/pm)" : "24 hour";
    case SETTINGS_DEPARTURES:
      snprintf(result, sizeof(result), "%d services", value);
      return result;
    default:
      return "";
  }
}

int settings_next_value(int setting, int value) {
  switch (setting) {
    case SETTINGS_LARGE_TEXT:
    case SETTINGS_COLOURS:
    case SETTINGS_SORT:
    case SETTINGS_CLOCK:
      return value ? 0 : 1;
    case SETTINGS_FAVOURITES:
      return (value + 1) % 3;
    case SETTINGS_DEPARTURES: {
      const int counts[] = {5, 8, 10, 15, 20};
      int index = 2;
      for (int i = 0; i < 5; i++) {
        if (counts[i] == value) index = i;
      }
      return counts[(index + 1) % 5];
    }
    default:
      return value;
  }
}

void format_departure_row(const DepartureRow *row, char *title, size_t title_size,
                          char *subtitle, size_t subtitle_size) {
  snprintf(title, title_size, "%s  %s", row->time, row->destination);
  if (row->platform[0]) {
    snprintf(subtitle, subtitle_size, "%s  Plat %s", row->status, row->platform);
  } else {
    snprintf(subtitle, subtitle_size, "%s", row->status);
  }
}

const char *departures_empty_subtitle(bool route_set, bool tracker, bool loading) {
  (void)tracker;
  if (!route_set) return "Set a start station";
  if (loading) return "Loading...";
  return "No trains found";
}

int minutes_until_c(const char *value, int now_minutes) {
  int target;
  if (now_minutes < 0 || !parse_hhmm(value, &target)) return DUE_UNKNOWN;
  int diff = target - now_minutes;
  if (diff < -720) diff += 1440;
  if (diff > 720) diff -= 1440;
  return diff;
}
