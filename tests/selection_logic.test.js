'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const journeyStore = require('../src/pkjs/common/journey_store.js');
const stationLogic = require('../src/pkjs/common/station_logic.js');

function storage() {
  const values = new Map();
  return {
    getItem: key => values.has(key) ? values.get(key) : null,
    setItem: (key, value) => values.set(key, String(value)),
    removeItem: key => values.delete(key)
  };
}

test('recent stations and journeys are deduplicated and most recent first', () => {
  const store = storage();
  journeyStore.addRecentStation(store, { crs: 'PAD', name: 'London Paddington' });
  journeyStore.addRecentStation(store, { crs: 'ABW', name: 'Abbey Wood' });
  journeyStore.addRecentStation(store, { crs: 'PAD', name: 'London Paddington' });
  assert.deepEqual(journeyStore.recentStations(store).map(item => item.crs), ['PAD', 'ABW']);

  journeyStore.addRecentJourney(store, 'PAD', 'ABW');
  journeyStore.addRecentJourney(store, 'PAD', 'BDS');
  journeyStore.addRecentJourney(store, 'PAD', 'ABW');
  assert.deepEqual(journeyStore.recentJourneys(store).map(item => item.from + '>' + item.to), [
    'PAD>ABW', 'PAD>BDS'
  ]);

  journeyStore.addRecentJourney(store, 'PAD', 'ABW', 'London Paddington', 'Abbey Wood');
  journeyStore.addRecentJourney(store, 'PAD', 'ABW');
  assert.equal(journeyStore.recentJourneys(store)[0].fromName, 'London Paddington');
});

test('favourite journeys can be added once and deleted', () => {
  const store = storage();
  assert.equal(journeyStore.addFavourite(store, 'PAD', 'ABW'), true);
  assert.equal(journeyStore.addFavourite(store, 'PAD', 'ABW'), false);
  assert.equal(journeyStore.favourites(store).length, 1);
  journeyStore.deleteFavourite(store, 'PAD', 'ABW');
  assert.deepEqual(journeyStore.favourites(store), []);
});

test('station lookup finds CRS and name matches and ranks nearest stations', () => {
  const stations = [
    ['PAD', 'London Paddington', 51.516, -0.176],
    ['ABW', 'Abbey Wood', 51.491, 0.120],
    ['BDS', 'Bond Street', 51.514, -0.148]
  ];
  assert.deepEqual(stationLogic.findStation(stations, 'pad'), { crs: 'PAD', name: 'London Paddington' });
  assert.deepEqual(stationLogic.search(stations, 'bond', 5).map(item => item.crs), ['BDS']);
  const nearest = stationLogic.nearest(stations, 51.515, -0.15, 2);
  assert.equal(nearest[0].crs, 'BDS');
  assert.equal(nearest.length, 2);
});
