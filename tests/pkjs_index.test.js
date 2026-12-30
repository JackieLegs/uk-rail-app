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

const stations = [
  ['PAD', 'London Paddington', 51.516, -0.176],
  ['ABW', 'Abbey Wood', 51.491, 0.120],
  ['BDS', 'Bond Street', 51.514, -0.148]
];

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
    navigator: {
      geolocation: {
        getCurrentPosition: success => success({ coords: { latitude: 51.515, longitude: -0.15 } })
      }
    },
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
      if (id === './common/train_logic.js') return require('../src/pkjs/common/train_logic.js');
      if (id === './common/rail_logic.js') return require('../src/pkjs/common/rail_logic.js');
      if (id === './common/pin_store.js') return require('../src/pkjs/common/pin_store.js');
      if (id === './common/timeline_logic.js') return require('../src/pkjs/common/timeline_logic.js');
      if (id === './common/journey_store.js') return require('../src/pkjs/common/journey_store.js');
      if (id === './common/station_logic.js') return require('../src/pkjs/common/station_logic.js');
      if (id === './stations.js') return stations;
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
    payload: { Command: 'departure_detail', ArgFrom: 'PAD', ArgTo: 'ABW', ServiceId: 'wanted' }
  });
  const detail = h.sent.find(message => message.Command === 'detail');
  assert.ok(detail);
  assert.equal(detail.Carriages, 2);
  assert.equal(detail.Calls, 'BDS\tBond Street\t08:37\t08:40');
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
    payload: { Command: 'departure_detail', ArgFrom: 'PAD', ArgTo: 'ABW', ServiceId: 'wanted' }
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

test('watch station selection resolves names and provides station choices', () => {
  const h = harness();
  h.handlers.appmessage({
    payload: { Command: 'resolve', ArgIndex: 0, ArgFrom: 'PAD', ArgName: 'London Paddington' }
  });
  const resolved = h.sent.find(message => message.Command === 'station_resolved');
  assert.ok(resolved);
  assert.equal(resolved.ResolvedName, 'London Paddington');

  h.handlers.appmessage({ payload: { Command: 'list_recent_stations', ArgIndex: 0 } });
  const choices = h.sent.find(message => message.Command === 'choices');
  assert.ok(choices);
  assert.equal(choices.ArgSeq, 1);
  const stationRows = choices.Rows.split('\n');
  assert.match(stationRows[0], /Nearest GPS/);
  assert.match(stationRows[1], /Enter Code/);
  assert.match(stationRows[2], /Search by Name/);
  assert.equal(stationRows[0].split('\t')[2], '__nearest');
  assert.equal(stationRows[1].split('\t')[2], '__crs');
  assert.equal(stationRows[2].split('\t')[2], '__search');
  assert.match(choices.Rows, /London Paddington/);
  assert.ok(choices.Rows.split('\n').every(row => row.split('\t').length === 6));

  h.handlers.appmessage({ payload: { Command: 'search', ArgIndex: 1, ArgName: 'bond' } });
  const search = h.sent.filter(message => message.Command === 'choices').pop();
  assert.equal(search.ArgSeq, 2);
  assert.match(search.Rows, /Bond Street/);

  h.handlers.appmessage({ payload: { Command: 'nearest', ArgIndex: 0 } });
  const nearest = h.sent.filter(message => message.Command === 'choices').pop();
  assert.match(nearest.Rows, /Bond Street/);
});

test('watch favourite journeys can be saved, listed, and deleted', () => {
  const h = harness();
  h.handlers.appmessage({ payload: { Command: 'save_favourite', ArgFrom: 'PAD', ArgTo: 'ABW' } });
  assert.ok(h.sent.some(message => message.Command === 'notice'));

  h.handlers.appmessage({ payload: { Command: 'list_favourites', ArgSeq: 4 } });
  const choices = h.sent.find(message => message.Command === 'choices');
  assert.equal(choices.ArgSeq, 4);
  assert.match(choices.Rows, /PAD/);
  assert.match(choices.Rows, /ABW/);

  h.handlers.appmessage({ payload: { Command: 'delete_favourite', ArgFrom: 'PAD', ArgTo: 'ABW' } });
  h.handlers.appmessage({ payload: { Command: 'list_favourites', ArgSeq: 5 } });
  const remaining = h.sent.filter(message => message.Command === 'choices').pop();
  assert.doesNotMatch(remaining.Rows, /PAD/);
});

test('journey tracker lists departed trains and reuses them for details', () => {
  const departed = JSON.parse(JSON.stringify(service));
  departed.std = '00:00';
  departed.etd = '00:00';
  const h = harness([{ status: 200, data: { trainServices: [departed] } }]);
  h.handlers.appmessage({ payload: { Command: 'journey_status', ArgFrom: 'PAD', ArgTo: 'ABW' } });

  const list = h.sent.find(message => message.Command === 'departures');
  assert.ok(list);
  assert.equal(list.ArgSeq, 1);
  assert.match(list.Rows, /wanted/);

  h.handlers.appmessage({
    payload: { Command: 'departure_detail', ArgFrom: 'PAD', ArgTo: 'ABW', ServiceId: 'wanted', ArgSeq: 1 }
  });
  assert.equal(h.requests.length, 1);
  assert.ok(h.sent.some(message => message.Command === 'detail' && message.ServiceId === 'wanted'));
});

test('watch recent journeys can be listed for reload', () => {
  const h = harness();
  h.handlers.appmessage({ payload: { Command: 'journey_selected', ArgFrom: 'PAD', ArgTo: 'ABW' } });
  h.handlers.appmessage({ payload: { Command: 'list_recent_journeys' } });
  const choices = h.sent.find(message => message.Command === 'choices');
  assert.ok(choices);
  assert.equal(choices.ArgSeq, 3);
  assert.match(choices.Rows, /PAD/);
  assert.match(choices.Rows, /ABW/);
});

test('departure settings control result count, expected-time ordering, and clock format', () => {
  const expectedTimes = ['10:00', '08:00', '11:00', '07:00', '12:00', '06:00'];
  const services = expectedTimes.map((etd, index) => {
    const item = JSON.parse(JSON.stringify(service));
    item.serviceID = 's' + index;
    item.std = '09:00';
    item.etd = etd;
    return item;
  });
  const h = harness([{ status: 200, data: { trainServices: services } }]);
  h.handlers.appmessage({
    payload: { Command: 'departures', ArgFrom: 'PAD', ArgTo: 'ABW', DepCount: 5, SortEtd: 1, Clock12: 1 }
  });
  const list = h.sent.find(message => message.Command === 'departures');
  const rows = list.Rows.split('\n');
  assert.equal(rows.length, 5);
  assert.match(rows[0], /s5/);
  assert.match(rows[0], /9:00am/);
  assert.match(rows[0], /Exp 6:00am/);
});

test('favourite display setting supports name, CRS, and combined formats', () => {
  const h = harness();
  h.handlers.appmessage({ payload: { Command: 'save_favourite', ArgFrom: 'PAD', ArgTo: 'ABW' } });
  h.handlers.appmessage({ payload: { Command: 'list_favourites', ArgSeq: 4, FavCrs: 0 } });
  let choices = h.sent.filter(message => message.Command === 'choices').pop();
  assert.equal(choices.Rows.split('\n')[0].split('\t')[0], 'London Paddington > Abbey Wood');

  h.handlers.appmessage({ payload: { Command: 'list_favourites', ArgSeq: 4, FavCrs: 1 } });
  choices = h.sent.filter(message => message.Command === 'choices').pop();
  assert.equal(choices.Rows.split('\n')[0].split('\t')[0], 'PAD > ABW');

  h.handlers.appmessage({ payload: { Command: 'list_favourites', ArgSeq: 4, FavCrs: 2 } });
  choices = h.sent.filter(message => message.Command === 'choices').pop();
  const combined = choices.Rows.split('\n')[0].split('\t');
  assert.equal(combined[0], 'PAD > ABW');
  assert.equal(combined[1], 'London Paddington > Abbey Wood');
});

test('journey info returns readable disruption messages', () => {
  const data = {
    trainServices: [service],
    areServicesAvailable: true,
    nrccMessages: { message: [{ Value: '<b>Unexpected delay</b>' }] }
  };
  const h = harness([{ status: 200, data }]);
  h.handlers.appmessage({ payload: { Command: 'journey_info', ArgFrom: 'PAD', ArgTo: 'ABW' } });
  const info = h.sent.find(message => message.Command === 'choices');
  assert.ok(info);
  assert.equal(info.ArgSeq, 19);
  assert.match(info.Rows, /Unexpected delay/);
  assert.doesNotMatch(info.Rows, /<b>/);
});
