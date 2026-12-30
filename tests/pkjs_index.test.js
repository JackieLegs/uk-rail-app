'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

const service = {
  serviceID: 'wanted',
  std: '08:34',
  etd: '08:37',
  platform: 'A',
  operator: 'Elizabeth Line',
  formation: { coaches: [{ number: '1' }, { number: '2' }] },
  destination: [{ locationName: 'Abbey Wood', crs: 'ABW' }],
  subsequentCallingPoints: [{
    callingPoint: [
      { locationName: 'Bond Street', crs: 'BDS', st: '08:37', et: '08:40' },
      { locationName: 'Abbey Wood', crs: 'ABW', st: '09:04', et: '09:12', platform: 'B' }
    ]
  }]
};

function storage() {
  const values = new Map();
  return {
    getItem: key => values.has(key) ? values.get(key) : null,
    setItem: (key, value) => values.set(key, String(value)),
    removeItem: key => values.delete(key)
  };
}

function harness(responses) {
  const handlers = {};
  const sent = [];
  const requests = [];
  const timelinePins = [];
  const deletedTimelinePins = [];
  const localStorage = storage();
  const queue = (responses || []).slice();

  function FakeXHR() {
    requests.push(this);
  }
  FakeXHR.prototype.open = function (method, url) {
    this.method = method;
    this.url = url;
  };
  FakeXHR.prototype.setRequestHeader = function () {};
  FakeXHR.prototype.send = function () {
    const response = queue.shift() || { status: 200, data: { trainServices: [service] } };
    this.status = response.status;
    this.responseText = JSON.stringify(response.data);
    this.onload();
  };

  function Clay() {}
  const context = {
    console: { log: () => {} },
    Date,
    JSON,
    Math,
    String,
    Array,
    Object,
    Number,
    RegExp,
    Error,
    isNaN,
    isFinite,
    encodeURIComponent,
    setTimeout: () => 1,
    clearTimeout: () => {},
    localStorage,
    XMLHttpRequest: FakeXHR,
    Pebble: {
      addEventListener: (name, callback) => { handlers[name] = callback; },
      sendAppMessage: (message, success) => {
        sent.push(message);
        if (success) success();
      },
      insertTimelinePin: pin => timelinePins.push(pin),
      deleteTimelinePin: id => deletedTimelinePins.push(id),
      showSimpleNotificationOnPebble: () => {}
    },
    require: id => {
      if (id === 'pebble-clay') return Clay;
      if (id === './config.json') return {};
      if (id === '../common/train_logic.js') return require('../src/common/train_logic.js');
      if (id === '../common/rail_logic.js') return require('../src/common/rail_logic.js');
      if (id === '../common/pin_store.js') return require('../src/common/pin_store.js');
      if (id === '../common/timeline_logic.js') return require('../src/common/timeline_logic.js');
      throw new Error(`Unexpected require: ${id}`);
    }
  };
  const source = fs.readFileSync('src/pkjs/index.js', 'utf8');
  vm.runInNewContext(source, context, { filename: 'index.js' });
  return { handlers, sent, requests, localStorage, timelinePins, deletedTimelinePins };
}

test('train messages include the number of carriages in the formation', () => {
  const h = harness();
  h.handlers.appmessage({
    payload: { Command: 'service_detail', ArgFrom: 'PAD', ArgTo: 'ABW', ServiceId: 'wanted' }
  });
  const detail = h.sent.find(message => message.Command === 'detail');
  assert.ok(detail);
  assert.equal(detail.Carriages, 2);
});

test('departures, detail, and pin follow one serviceID', () => {
  const h = harness();
  assert.equal(typeof h.handlers.appmessage, 'function');

  h.handlers.appmessage({ payload: { Command: 'departures', ArgFrom: 'PAD', ArgTo: 'ABW' } });
  assert.equal(h.requests.length, 1);
  assert.match(h.requests[0].url, /GetDepBoardWithDetails\/PAD/);
  assert.match(h.requests[0].url, /filterCrs=ABW/);
  const departures = h.sent.find(message => message.Command === 'departures');
  assert.ok(departures);
  assert.match(departures.Rows, /wanted/);

  h.handlers.appmessage({
    payload: { Command: 'service_detail', ArgFrom: 'PAD', ArgTo: 'ABW', ServiceId: 'wanted' }
  });
  assert.equal(h.requests.length, 1, 'detail reuses the departures cache');
  const detail = h.sent.find(message => message.Command === 'detail');
  assert.equal(detail.ServiceId, 'wanted');
  assert.equal(detail.ArrExpected, '09:12');

  h.handlers.appmessage({
    payload: { Command: 'pin', ArgFrom: 'PAD', ArgTo: 'ABW', ServiceId: 'wanted' }
  });
  assert.equal(h.requests.length, 1, 'pin reuses the detail cache');
  const pin = JSON.parse(h.localStorage.getItem('pinnedTrain'));
  assert.equal(pin.id, 'wanted');
  assert.equal(pin.departure.expected, '08:37');
  assert.equal(pin.arrival.expected, '09:12');
  assert.ok(h.sent.some(message => message.Command === 'pinned' && message.ServiceId === 'wanted'));
});

test('refresh alerts when a pinned train changes platform at either station', () => {
  const h = harness();
  const end = service.subsequentCallingPoints[0].callingPoint[1];
  const originalPlatform = service.platform;
  try {
    h.handlers.appmessage({
      payload: { Command: 'pin', ArgFrom: 'PAD', ArgTo: 'ABW', ServiceId: 'wanted' }
    });
    assert.equal(h.sent.filter(message => message.Command === 'platform_alert').length, 0);

    h.handlers.appmessage({
      payload: { Command: 'refresh_pin', ArgFrom: 'PAD', ArgTo: 'ABW', ServiceId: 'wanted' }
    });
    assert.equal(h.sent.filter(message => message.Command === 'platform_alert').length, 0);

    service.platform = 'C';
    end.platform = 'D';
    h.handlers.appmessage({
      payload: { Command: 'departures', ArgFrom: 'PAD', ArgTo: 'ABW' }
    });
    h.handlers.appmessage({
      payload: { Command: 'refresh_pin', ArgFrom: 'PAD', ArgTo: 'ABW', ServiceId: 'wanted' }
    });

    const alerts = h.sent.filter(message => message.Command === 'platform_alert');
    assert.equal(alerts.length, 2);
    assert.ok(alerts.some(message => /PAD/.test(message.ErrorText) && /A/.test(message.ErrorText) && /C/.test(message.ErrorText)));
    assert.ok(alerts.some(message => /ABW/.test(message.ErrorText) && /B/.test(message.ErrorText) && /D/.test(message.ErrorText)));
  } finally {
    service.platform = originalPlatform;
    end.platform = 'B';
  }
});

test('pinning adds timeline entries and unpinning removes them', () => {
  const h = harness();
  h.handlers.appmessage({
    payload: { Command: 'pin', ArgFrom: 'PAD', ArgTo: 'ABW', ServiceId: 'wanted' }
  });

  assert.equal(h.timelinePins.length, 2);
  assert.deepEqual(h.timelinePins.map(pin => pin.id), [
    'uk-rail-pin-wanted-departure',
    'uk-rail-pin-wanted-arrival'
  ]);

  h.handlers.appmessage({
    payload: { Command: 'unpin', ArgFrom: 'PAD', ArgTo: 'ABW', ServiceId: 'wanted' }
  });
  assert.deepEqual(h.deletedTimelinePins, [
    'uk-rail-pin-wanted-departure',
    'uk-rail-pin-wanted-arrival'
  ]);
});
