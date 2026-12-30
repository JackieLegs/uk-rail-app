#pragma once

#include <stdbool.h>
#include <stddef.h>

#define DUE_UNKNOWN (-2147483647 - 1)
#define CARRIAGE_UNKNOWN (-1)
#define SETTINGS_LARGE_TEXT 0
#define SETTINGS_SORT 1
#define SETTINGS_FAVOURITES 2
#define SETTINGS_CLOCK 3
#define SETTINGS_DEPARTURES 4
#define SETTINGS_COLOURS 5

typedef struct {
  char time[16];
  char destination[48];
  char status[24];
  char service_id[64];
  char platform[8];
} DepartureRow;

typedef struct {
  char title[64];
  char subtitle[96];
  char code[16];
  char code2[16];
  char name[48];
  char name2[48];
} ChoiceRow;

typedef struct {
  char crs[8];
  char name[48];
  char scheduled[16];
  char estimated[16];
} CallingPointRow;

void format_due(char *buffer, size_t size, int minutes, bool arrival);
void format_carriages(char *buffer, size_t size, int carriages);
bool departure_row_parse(char *line, DepartureRow *row);
bool choice_row_parse(char *line, ChoiceRow *row);
bool calling_point_row_parse(char *line, CallingPointRow *row);
const char *settings_value_text(int setting, int value);
int settings_next_value(int setting, int value);
const char *departures_empty_subtitle(bool route_set, bool tracker, bool loading);
void format_departure_row(const DepartureRow *row, char *title, size_t title_size,
                          char *subtitle, size_t subtitle_size);
int minutes_until_c(const char *value, int now_minutes);
