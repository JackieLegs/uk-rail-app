# UK Rail — Pebble app store listing

## App details

- **Name:** UK Rail
- **Version:** 1.0.0
- **UUID:** 7f3a9c21-6b4e-4f8a-9c2d-51e7a0b6d842
- **Category:** Tools & Utilities
- **Platforms:** basalt (Pebble Time), chalk (Pebble Time Round), diorite (Pebble 2), emery (Pebble Time 2)
- **Source / support:** https://github.com/JackieLegs/uk-rail-app

## Short description

Live UK train departures, pinned trains, and journey tools on your Pebble.

## Long description

UK Rail puts National Rail live departure boards on your Pebble. Set a start and destination, then check the next direct trains between them with real-time status, platforms, and calling points.

Works out of the box with the hosted UK Rail data source — no National Rail API key needed. You can optionally add your own free Rail Data Marketplace key in Settings.

### Features

- Live direct departures for your route, with scheduled/expected times, status, destination, and platform
- Choose stations on the watch using recent stations, nearest station via GPS, name search, or three-letter CRS code entry
- Train details show departure and arrival times plus intermediate stops with scheduled and estimated times
- Journey Tracker / Past Trains shows trains that have already departed
- Pin a train for countdowns, platform-change alerts, carriage counts, and Timeline departure/arrival pins
- Recent and favourite journeys, swap direction, save and delete favourites
- Journey Info shows route details, delays, and disruption messages
- High-contrast black-and-white UI with a time bar across every menu
- Settings for large text, sort order, favourite display, 12/24-hour clock, departure count, and colours

### Data and privacy

Departures data comes from National Rail Darwin / LDBWS. The default hosted source fetches it for you; a personal Rail Data Marketplace key is optional and is only used for direct requests. Location is used only when you choose “Nearest GPS” and is not stored by the app.

### Credits and licences

- Departures data: National Rail Enquiries (Darwin / LDBWS), provided as-is
- Station database: davwheat/uk-railway-stations, ODbL
- Large-text font: Fira Sans Condensed, (c) The Mozilla Foundation, SIL Open Font License 1.1
- Train icon: Icons8 (icons8.com)

## Screenshots — Pebble Time 2 (emery)

1. `screenshots/01-main-menu.png` — Main menu with Pinned, Favourites, Recent, and station selection
2. `screenshots/02-station-picker.png` — Set Start station picker: GPS, CRS code, or name search
3. `screenshots/03-crs-code.png` — Three-letter CRS code entry with letter tiles
4. `screenshots/04-settings.png` — Watch settings: large text, sorting, favourites, clock, departures, colours
5. `screenshots/05-about.png` — About screen with data source and licence credits

## Screenshots — Pebble 2 (diorite)

1. `screenshots/diorite/01-main-menu.png` — Main menu with Pinned, Favourites, and Recent
2. `screenshots/diorite/02-station-picker.png` — Set Start station picker: GPS, CRS code, or name search
3. `screenshots/diorite/03-crs-code.png` — Three-letter CRS code entry with letter tiles
4. `screenshots/diorite/04-settings.png` — Watch settings: large text, sorting, favourites, clock, departures, colours
5. `screenshots/diorite/05-about.png` — About screen with data source and licence credits

## App icons

- `icons/icon-48.png` — 48×48 small watch app locker icon
- `icons/icon-144.png` — 144×144 large watch app locker icon

Both icons are transparent PNGs with a white train-front glyph and a black outline for contrast on light backgrounds.

## Publish notes

- The app uses the existing `configurable` capability and no special watch permissions.
- The default data source uses a hosted proxy; do not commit personal API keys.
- The `pebble-clay` dependency does not support `flint` or `gabbro`, so those targets are not declared.
- Before publishing, confirm the app store support URL, licence/attribution requirements, and any required privacy disclosure for location and optional API keys.