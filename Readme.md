# UK Rail Pin

UK Rail Pin is a Pebble watchapp for UK train journeys. It shows direct departures for a saved route and lets you pin a service to see departure and arrival countdowns on a Pebble Time 2 (`emery`) and the other Pebble SDK 3 platforms enabled in `package.json`.

## Features

- Set a start and end station in phone settings or directly on the watch using recent stations, GPS, name search, or CRS entry.
- Browse up to 10 direct services in the next two hours, including times, status, destination, and platform.
- Open a service to see its departure and arrival times at the selected stations.
- Use Journey Tracker to select trains that have already departed and open their details.
- Reload recent or favourite journeys from the watch, swap direction, and save or delete favourites.
- Pin one train and view countdowns on the watch.
- See carriage counts when National Rail supplies the train formation.
- Get an alert if a pinned train changes platform at the start or end station.
- Add the pinned train's departure and arrival times to the Pebble Timeline; refreshes update them and unpinning removes them.
- Refresh the pinned train every five minutes while its screen is open.
- Optionally receive a notification when a pinned service is within five minutes of departure or arrival.
- Use the hosted UK Rail data source by default, or configure a personal Rail Data Marketplace API key.

The watch UI is written in C. Phone-side PebbleKit JavaScript handles settings, National Rail requests, and communication with the watch.

## Requirements

- Pebble SDK 3 and the `pebble` command-line tool
- Node.js 18 or newer for the JavaScript tests
- npm

## Build

Install the JavaScript dependency and build the watchapp with the Pebble SDK:

```sh
npm install
pebble build
```

The packaged app is written to `build/UKRailPin.pbw`. The manifest includes the `emery` target used by the Pebble Time 2.

## Configure and use

1. Open the UK Rail Pin settings in the Pebble phone app.
2. Enter the start and end station CRS codes, for example `PAD` for London Paddington and `ABW` for Abbey Wood. Station names are optional.
3. Choose **UK Rail (no account needed)** or **Personal Rail Data key**. For the personal option, enter your Rail Data Marketplace consumer key and, if needed, a custom API base URL.
4. Save the settings, or use the watch's **Start station** and **End station** menu items to choose stations directly.
5. Choose **Departures** for upcoming trains or **Journey tracker** for departed trains.
6. Select a service to view its details, then choose **Pin this train** to keep it in the pinned-train view.

Use **Recent journeys** or **Favourite journeys** to reload a route, **Swap direction** to reverse it, and **Save current journey** to add it to favourites.

Timeline entries are local pins created by the Pebble phone app for the pinned train. They use the latest expected departure and arrival times.

The default data source uses a hosted proxy. A personal API key is only used for requests to the personal data source and should not be committed to the repository.

## Project layout

- `src/c/` — Pebble watch UI, message handling, and C presentation helpers
- `src/pkjs/` — PebbleKit JS entry point and phone settings configuration
- `src/common/` — shared JavaScript for train logic, route handling, and pinned-train storage
- `tests/` — JavaScript and C tests
- `package.json` — package metadata, Pebble manifest, and dependencies
- `wscript` — Pebble SDK build configuration

## Station data

Offline station names, coordinates, name search, and nearest-station lookup use the
[davwheat/uk-railway-stations](https://github.com/davwheat/uk-railway-stations) database
(ODbL), included in `src/pkjs/stations.js` with its source attribution.

## Tests

Run the JavaScript tests:

```sh
node --test tests/*.test.js
```

Run the C presentation tests:

```sh
mkdir -p build
cc -std=c99 -Wall -Wextra tests/presentation_test.c src/c/presentation.c -o build/presentation_test
./build/presentation_test
```
