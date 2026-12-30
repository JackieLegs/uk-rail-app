#include "presentation.h"

#include <stdio.h>
#include <string.h>

void format_due(char *buffer, size_t size, int minutes, bool arrival) {
  if (minutes == DUE_UNKNOWN) {
    snprintf(buffer, size, "Time unknown");
  } else if (minutes == 0) {
    snprintf(buffer, size, "Due now");
  } else if (minutes > 0) {
    snprintf(buffer, size, "Due in %d min", minutes);
  } else {
    int past = -minutes;
    snprintf(buffer, size, "%s %d min ago", arrival ? "Arrived" : "Departed", past);
  }
}

void format_carriages(char *buffer, size_t size, int carriages) {
  if (carriages == CARRIAGE_UNKNOWN) {
    snprintf(buffer, size, "Carriage count unavailable");
  } else if (carriages == 1) {
    snprintf(buffer, size, "1 carriage");
  } else {
    snprintf(buffer, size, "%d carriages", carriages);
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

int minutes_until_c(const char *value, int now_minutes) {
  int target;
  if (now_minutes < 0 || !parse_hhmm(value, &target)) return DUE_UNKNOWN;
  int diff = target - now_minutes;
  if (diff < -720) diff += 1440;
  if (diff > 720) diff -= 1440;
  return diff;
}
