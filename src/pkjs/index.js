'use strict';

var Clay = require('pebble-clay');
var clayConfig = require('./config.json');
var clay = new Clay(clayConfig);

var trainLogic = require('../common/train_logic.js');
var railLogic = require('../common/rail_logic.js');
var pinStore = require('../common/pin_store.js');
var timelineLogic = require('../common/timeline_logic.js');

var DEFAULT_BASE = 'https://api1.raildata.org.uk/1010-live-departure-board-dep1_2/LDBWS/api/20220120';
var SERVER_BASE = 'https://uk-rail-api.uk-rail-api.workers.dev';
var MAX_DEPARTURES = 10;

var lastServices = [];
var lastFrom = '';
var lastTo = '';

function getSettings() {
  try {
    return JSON.parse(localStorage.getItem('clay-settings')) || {};
  } catch (error) {
    return {};
  }
}

function installId() {
  var id = null;
  try { id = localStorage.getItem('ukRailPinInstallId'); } catch (error) { id = null; }
  if (id) return id;
  id = 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, function (character) {
    var random = Math.random() * 16 | 0;
    return (character === 'x' ? random : (random & 0x3 | 0x8)).toString(16);
  });
  try { localStorage.setItem('ukRailPinInstallId', id); } catch (error) { /* keep for this run */ }
  return id;
}

function sources() {
  var settings = getSettings();
  var base = String(settings.ApiBase || '').trim() || DEFAULT_BASE;
  base = base.replace(/\/+$/, '');
  var key = String(settings.ApiKey || '').trim();
  var personal = settings.DataSource === 'personal' && key;
  var list = [];
  if (personal) list.push({ base: base, headers: { 'x-apikey': key }, kind: 'key' });
  list.push({ base: SERVER_BASE, headers: { 'X-UKRail-Install': installId() }, kind: 'server' });
  return list;
}

function requestJSON(url, headers, callback, timeoutMs) {
  var xhr = new XMLHttpRequest();
  xhr.open('GET', url, true);
  xhr.timeout = timeoutMs || 12000;
  xhr.setRequestHeader('User-Agent', 'UKRailPin-Pebble/1.0');
  Object.keys(headers).forEach(function (name) {
    xhr.setRequestHeader(name, headers[name]);
  });
  xhr.onload = function () {
    if (xhr.status >= 200 && xhr.status < 300) {
      try {
        callback(null, JSON.parse(xhr.responseText), xhr.status);
      } catch (error) {
        callback('Bad data', null, xhr.status);
      }
    } else if (xhr.status === 429) {
      callback('Rate limited - wait a minute', null, xhr.status);
    } else if (xhr.status === 401 || xhr.status === 403) {
      callback('National Rail rejected the API key', null, xhr.status);
    } else if (xhr.status === 404) {
      callback('Unknown station', null, xhr.status);
    } else {
      callback('HTTP ' + xhr.status, null, xhr.status);
    }
  };
  xhr.onerror = function () { callback('Network error', null, 0); };
  xhr.ontimeout = function () { callback('Timeout', null, 0); };
  xhr.send();
}

function fetchBoard(path, callback) {
  var list = sources();
  var index = 0;
  function attempt() {
    var source = list[index];
    var more = index + 1 < list.length;
    requestJSON(source.base + path, source.headers, function (error, data, status) {
      var retryable = status === 0 || status >= 500 || status === 429 ||
        (source.kind === 'key' && (status === 401 || status === 403));
      if (error && more && retryable) {
        index++;
        attempt();
        return;
      }
      callback(error, data);
    }, more ? 6000 : 12000);
  }
  attempt();
}

function send(message) {
  Pebble.sendAppMessage(message, function () {}, function (error) {
    console.log('UK Rail Pin send failed: ' + JSON.stringify(error));
  });
}

function sendError(text) {
  send({ Command: 'error', ErrorText: text });
}

function syncTimeline(summary) {
  if (typeof Pebble.insertTimelinePin !== 'function') return;
  timelineLogic.makePins(summary, new Date()).forEach(function (pin) {
    Pebble.insertTimelinePin(pin);
  });
}

function deleteTimeline(summary) {
  if (!summary || typeof Pebble.deleteTimelinePin !== 'function') return;
  timelineLogic.pinIds(summary).forEach(function (id) {
    Pebble.deleteTimelinePin(id);
  });
}

function field(value) {
  return String(value === undefined || value === null ? '' : value).replace(/[\t\n\r]+/g, ' ');
}

function locationName(location) {
  var item = location;
  if (Array.isArray(item)) item = item[0];
  if (item && item.location) item = Array.isArray(item.location) ? item.location[0] : item.location;
  return item ? (item.locationName || item.crs || '') : '';
}

function servicesFrom(data) {
  if (!data) return [];
  var services = data.trainServices;
  if (!services) return [];
  if (!Array.isArray(services)) services = [services];
  return services;
}

function nowMinutes() {
  try {
    var now = new Date();
    return now.getHours() * 60 + now.getMinutes();
  } catch (error) {
    return -1;
  }
}

function cacheServices(services, from, to) {
  lastServices = services;
  lastFrom = String(from || '').toUpperCase();
  lastTo = String(to || '').toUpperCase();
}

function cachedService(from, to, serviceId) {
  if (lastFrom !== String(from || '').toUpperCase() || lastTo !== String(to || '').toUpperCase()) return null;
  return railLogic.findService(lastServices, serviceId);
}

function serviceStatus(service) {
  if (service.isCancelled || service.etd === 'Cancelled') return 'Cancelled';
  if (trainLogic.minutesFromMidnight(service.etd) !== null && service.etd !== service.std) {
    return 'Exp ' + service.etd;
  }
  if (service.etd && service.etd !== 'On time') return service.etd;
  return 'On time';
}

function timeStatus(info) {
  if (info.cancelled || info.expected === 'Cancelled') return 'Cancelled';
  if (info.expected && info.scheduled && info.expected !== info.scheduled) return 'Exp ' + info.expected;
  return 'On time';
}

function getDepartures(from, to) {
  from = String(from || '').toUpperCase();
  to = String(to || '').toUpperCase();
  if (!from || !to) {
    sendError('Set start and end stations in phone Settings');
    return;
  }
  fetchBoard(railLogic.boardPath(from, to, false), function (error, data) {
    if (error) {
      sendError(error);
      return;
    }
    var now = nowMinutes();
    var services = servicesFrom(data).filter(function (service) {
      return railLogic.reachesDestination(service, to);
    }).sort(function (a, b) {
      var aTime = trainLogic.minutesUntil(a.std, now);
      var bTime = trainLogic.minutesUntil(b.std, now);
      if (aTime === null) aTime = 100000;
      if (bTime === null) bTime = 100000;
      return aTime - bTime;
    });
    cacheServices(services, from, to);
    if (!services.length) {
      sendError('No direct trains in the next 2 hrs');
      return;
    }
    var rows = services.slice(0, MAX_DEPARTURES).map(function (service) {
      return [
        field(service.std || '--:--'),
        field(locationName(service.destination) || to),
        field(serviceStatus(service)),
        field(service.serviceID || ''),
        field(service.platform || '')
      ].join('\t');
    });
    send({ Command: 'departures', Rows: rows.join('\n') });
  });
}

function fetchService(from, to, serviceId, callback) {
  var cached = cachedService(from, to, serviceId);
  if (cached) {
    callback(null, cached);
    return;
  }
  fetchBoard(railLogic.boardPath(from, to, false), function (error, data) {
    if (error) {
      callback(error, null);
      return;
    }
    var services = servicesFrom(data);
    cacheServices(services, from, to);
    var service = railLogic.findService(services, serviceId);
    if (service) {
      callback(null, service);
      return;
    }
    // A departed train can disappear from the future board. Darwin's historical
    // board retains it for about two hours and still carries calling-point ETs.
    fetchBoard(railLogic.boardPath(from, to, true), function (historyError, historyData) {
      if (historyError) {
        callback(historyError, null);
        return;
      }
      var historical = servicesFrom(historyData);
      cacheServices(historical, from, to);
      callback(null, railLogic.findService(historical, serviceId));
    });
  });
}

function sendTrain(command, service, from, to) {
  var summary = trainLogic.serviceSummary(service, from, to, nowMinutes());
  if (!summary) {
    sendError('Train is no longer available');
    return;
  }
  var message = {
    Command: command,
    ServiceId: summary.id,
    FromCode: summary.from,
    ToCode: summary.to,
    FromName: locationName(service.origin) || summary.from,
    ToName: summary.destination || summary.to,
    Destination: summary.destination || summary.to,
    Operator: summary.operator,
    Platform: summary.platform,
    DepPlatform: summary.departurePlatform,
    ArrPlatform: summary.arrivalPlatform,
    DepSched: summary.departure.scheduled,
    DepExpected: summary.departure.expected,
    DepStatus: timeStatus(summary.departure),
    ArrSched: summary.arrival.scheduled,
    ArrExpected: summary.arrival.expected,
    ArrStatus: timeStatus(summary.arrival)
  };
  if (summary.carriages !== null) message.Carriages = summary.carriages;
  if (summary.departure.minutesUntil !== null) message.DepCountdown = summary.departure.minutesUntil;
  if (summary.arrival.minutesUntil !== null) message.ArrCountdown = summary.arrival.minutesUntil;
  send(message);
  return summary;
}

function reminderKey(summary, noun) {
  var info = noun === 'departure' ? summary.departure : summary.arrival;
  return 'reminder:' + summary.id + ':' + noun + ':' + info.expected;
}

function checkReminders(summary) {
  if (!getSettings().Reminders) return;
  [
    { noun: 'departure', info: summary.departure, station: summary.from },
    { noun: 'arrival', info: summary.arrival, station: summary.to }
  ].forEach(function (item) {
    if (!trainLogic.shouldRemind(item.info.minutesUntil, 5)) return;
    var key = reminderKey(summary, item.noun);
    if (localStorage.getItem(key)) return;
    localStorage.setItem(key, '1');
    var text = item.noun === 'departure'
      ? 'Train due to depart ' + item.station + ' at ' + item.info.expected
      : 'Train due to arrive ' + item.station + ' at ' + item.info.expected;
    Pebble.showSimpleNotificationOnPebble('UK Rail Pin', text);
  });
}

function pinService(from, to, serviceId, command) {
  fetchService(from, to, serviceId, function (error, service) {
    if (error) {
      sendError(error);
      return;
    }
    if (!service) {
      sendError('Pinned train is no longer on the departure board');
      return;
    }
    var summary = trainLogic.serviceSummary(service, from, to, nowMinutes());
    var previousPin = pinStore.loadPin(localStorage);
    var isRefresh = command === 'refresh_pin' && previousPin && previousPin.id === summary.id;
    var savedSummary = summary;
    if (isRefresh) {
      savedSummary.pinnedDeparturePlatform = previousPin.pinnedDeparturePlatform ||
        previousPin.departurePlatform || previousPin.platform || '';
      savedSummary.pinnedArrivalPlatform = previousPin.pinnedArrivalPlatform ||
        previousPin.arrivalPlatform || '';
      trainLogic.platformChanges(previousPin, summary).forEach(function (change) {
        var text = 'Platform changed at ' + change.crs + ': ' + change.from + ' -> ' + change.to;
        Pebble.showSimpleNotificationOnPebble('UK Rail Pin', text);
        send({ Command: 'platform_alert', ErrorText: text });
      });
    } else {
      savedSummary.pinnedDeparturePlatform = summary.departurePlatform;
      savedSummary.pinnedArrivalPlatform = summary.arrivalPlatform;
    }
    if (!isRefresh && previousPin && previousPin.id) deleteTimeline(previousPin);
    pinStore.savePin(localStorage, savedSummary);
    syncTimeline(savedSummary);
    sendTrain('pinned', service, from, to);
    checkReminders(summary);
  });
}

Pebble.addEventListener('appmessage', function (event) {
  var payload = event.payload || {};
  var from = String(payload.ArgFrom || '').toUpperCase();
  var to = String(payload.ArgTo || '').toUpperCase();
  var serviceId = payload.ServiceId || '';
  switch (payload.Command) {
    case 'departures':
      getDepartures(from, to);
      break;
    case 'service_detail':
      fetchService(from, to, serviceId, function (error, service) {
        if (error) sendError(error);
        else if (!service) sendError('Train is no longer available');
        else sendTrain('detail', service, from, to);
      });
      break;
    case 'pin':
      pinService(from, to, serviceId, 'pin');
      break;
    case 'refresh_pin':
      pinService(from, to, serviceId, 'refresh_pin');
      break;
    case 'unpin':
      deleteTimeline(pinStore.loadPin(localStorage));
      pinStore.clearPin(localStorage);
      send({ Command: 'unpinned' });
      break;
  }
});

Pebble.addEventListener('webviewclosed', function (event) {
  if (!event.response) return;
  try {
    var settings = JSON.parse(event.response);
    if (settings.FromCode && settings.ToCode) {
      send({
        Command: 'route',
        FromCode: String(settings.FromCode).toUpperCase(),
        ToCode: String(settings.ToCode).toUpperCase(),
        FromName: settings.FromName || settings.FromCode,
        ToName: settings.ToName || settings.ToCode
      });
    }
  } catch (error) {
    console.log('UK Rail Pin settings response was not JSON');
  }
});

Pebble.addEventListener('ready', function () {
  console.log('UK Rail Pin JS ready');
});
