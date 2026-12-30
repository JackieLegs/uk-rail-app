'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const timeline = require('../src/pkjs/common/timeline_logic.js');

test('timeline pins contain departure and arrival times for a pinned train', () => {
  const summary = {
    id: 'wanted',
    from: 'PAD',
    to: 'ABW',
    destination: 'Abbey Wood',
    departurePlatform: 'A',
    arrivalPlatform: 'B',
    departure: { scheduled: '08:34', expected: '08:37' },
    arrival: { scheduled: '09:04', expected: '09:12' }
  };
  const now = new Date(2026, 0, 15, 8, 0);
  const pins = timeline.makePins(summary, now);

  assert.equal(pins.length, 2);
  assert.equal(pins[0].id, 'uk-rail-pin-wanted-departure');
  assert.equal(pins[0].time, new Date(2026, 0, 15, 8, 37).toISOString());
  assert.equal(pins[0].layout.title, 'Departure PAD');
  assert.equal(pins[1].id, 'uk-rail-pin-wanted-arrival');
  assert.equal(pins[1].time, new Date(2026, 0, 15, 9, 12).toISOString());
  assert.equal(pins[1].layout.title, 'Arrival ABW');
});

test('timeline pins roll times after midnight into the next day', () => {
  const summary = {
    id: 'overnight',
    from: 'PAD',
    to: 'ABW',
    departure: { scheduled: '23:55', expected: '00:10' },
    arrival: { scheduled: '00:05', expected: '00:20' }
  };
  const pins = timeline.makePins(summary, new Date(2026, 0, 15, 23, 50));

  assert.equal(pins[0].time, new Date(2026, 0, 16, 0, 10).toISOString());
  assert.equal(pins[1].time, new Date(2026, 0, 16, 0, 20).toISOString());
});
