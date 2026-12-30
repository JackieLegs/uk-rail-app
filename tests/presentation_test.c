#include <assert.h>
#include <stdbool.h>
#include <stdio.h>
#include <string.h>

#include "../src/c/presentation.h"

int main(void) {
  char text[64];

  format_due(text, sizeof(text), 12, false);
  assert(strcmp(text, "Due in 12 min") == 0);
  format_due(text, sizeof(text), 0, false);
  assert(strcmp(text, "Due now") == 0);
  format_due(text, sizeof(text), -3, false);
  assert(strcmp(text, "Departed 3 min ago") == 0);
  format_due(text, sizeof(text), -1, true);
  assert(strcmp(text, "Arrived 1 min ago") == 0);
  format_due(text, sizeof(text), DUE_UNKNOWN, false);
  assert(strcmp(text, "Time unknown") == 0);

  format_carriages(text, sizeof(text), 2);
  assert(strcmp(text, "2 carriages") == 0);
  format_carriages(text, sizeof(text), 1);
  assert(strcmp(text, "1 carriage") == 0);
  format_carriages(text, sizeof(text), -1);
  assert(strcmp(text, "Carriage count unavailable") == 0);

  DepartureRow row;
  char line[] = "08:34\tAbbey Wood\tOn time\tservice-1\tA";
  assert(departure_row_parse(line, &row));
  assert(strcmp(row.time, "08:34") == 0);
  assert(strcmp(row.destination, "Abbey Wood") == 0);
  assert(strcmp(row.status, "On time") == 0);
  assert(strcmp(row.service_id, "service-1") == 0);
  assert(strcmp(row.platform, "A") == 0);
  char invalid[] = "not enough fields";
  assert(!departure_row_parse(invalid, &row));

  ChoiceRow choice;
  char choice_line[] = "London Paddington\tPAD\tPAD\t\tLondon Paddington\t";
  assert(choice_row_parse(choice_line, &choice));
  assert(strcmp(choice.title, "London Paddington") == 0);
  assert(strcmp(choice.subtitle, "PAD") == 0);
  assert(strcmp(choice.code, "PAD") == 0);
  assert(strcmp(choice.code2, "") == 0);
  assert(strcmp(choice.name, "London Paddington") == 0);
  assert(strcmp(choice.name2, "") == 0);

  ChoiceRow special;
  char special_line[] = "Nearest station\tUse GPS\t__nearest\t\t\t";
  assert(choice_row_parse(special_line, &special));
  assert(strcmp(special.code, "__nearest") == 0);

  assert(minutes_until_c("00:10", 23 * 60 + 45) == 25);
  assert(minutes_until_c("23:55", 5) == -10);
  assert(minutes_until_c("not-a-time", 600) == DUE_UNKNOWN);

  assert(strcmp(settings_value_text(SETTINGS_LARGE_TEXT, 1), "On") == 0);
  assert(strcmp(settings_value_text(SETTINGS_SORT, 1), "Expected time") == 0);
  assert(strcmp(settings_value_text(SETTINGS_FAVOURITES, 2), "CRS + name") == 0);
  assert(strcmp(settings_value_text(SETTINGS_CLOCK, 1), "12 hour (am/pm)") == 0);
  assert(strcmp(settings_value_text(SETTINGS_DEPARTURES, 15), "15 services") == 0);
  assert(settings_next_value(SETTINGS_DEPARTURES, 20) == 5);
  assert(settings_next_value(SETTINGS_CLOCK, 1) == 0);
  assert(settings_next_value(SETTINGS_LARGE_TEXT, 0) == 1);

  assert(strcmp(departures_empty_subtitle(false, false, false), "Choose a route first") == 0);
  assert(strcmp(departures_empty_subtitle(true, false, false), "No trains match this route") == 0);
  assert(strcmp(departures_empty_subtitle(true, false, true), "Loading trains...") == 0);
  assert(strcmp(departures_empty_subtitle(false, true, false), "Try again later") == 0);

  DepartureRow formatted;
  char row_title[64];
  char row_subtitle[64];
  strcpy(formatted.time, "09:30");
  strcpy(formatted.destination, "Edinburgh");
  strcpy(formatted.status, "On time");
  strcpy(formatted.platform, "0");
  format_departure_row(&formatted, row_title, sizeof(row_title), row_subtitle, sizeof(row_subtitle));
  assert(strcmp(row_title, "09:30  Edinburgh") == 0);
  assert(strcmp(row_subtitle, "On time  Plat 0") == 0);
  formatted.platform[0] = '\0';
  format_departure_row(&formatted, row_title, sizeof(row_title), row_subtitle, sizeof(row_subtitle));
  assert(strcmp(row_subtitle, "On time") == 0);

  puts("presentation tests passed");
  return 0;
}
