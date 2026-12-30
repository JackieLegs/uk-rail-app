'use strict';

var Clay = require('pebble-clay');
var clayConfig = require('./config.json');
var clay = new Clay(clayConfig);

var trainLogic = require('../common/train_logic.js');
var railLogic = require('../common/rail_logic.js');
var pinStore = require('../common/pin_store.js');
var timelineLogic = require('../common/timeline_logic.js');
var journeyStore = require('../common/journey_store.js');
var stationLogic = require('../common/station_logic.js');
var stations = require('./stations.js');

var DEFAULT_BASE = 'https://api1.raildata.org.uk/1010-live-departure-board-dep1_2/LDBWS/api/20220120';
var SERVER_BASE = 'https://uk-rail-api.uk-rail-api.workers.dev';
var MAX_DEPARTURES = 10;

var lastServices = [];
var lastFrom = '';
var lastTo = '';
var trackerServices = [];
var trackerFrom = '';
var trackerTo = '';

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
    console.log('UK Rail send failed: ' + JSON.stringify(error));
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

function choiceRow(title, subtitle, code, code2, name, name2) {
  return [field(title), field(subtitle), field(code), field(code2), field(name), field(name2)].join('\t');
}

function sendChoices(kind, rows, limit) {
  send({ Command: 'choices', ArgSeq: kind, Rows: rows.slice(0, limit || 8).join('\n') });
}

function sendNotice(text) {
  send({ Command: 'notice', ErrorText: text });
}

function stationChoices(kind, list) {
  var rows = [
    choiceRow('Nearest GPS', 'Use My Location', '__nearest', '', '', ''),
    choiceRow('Enter Code', '3 Letter CRS Code', '__crs', '', '', ''),
    choiceRow('Search by Name', 'Station Name', '__search', '', '', '')
  ];
  (list || []).forEach(function (station) {
    var subtitle = station.crs;
    if (typeof station.distance === 'number') subtitle += '  ' + station.distance.toFixed(1) + ' mi';
    rows.push(choiceRow(station.name, subtitle, station.crs, '', station.name, ''));
  });
  sendChoices(kind, rows);
}

function journeyChoices(kind, list, favFormat, from, to) {
  var format = Number(favFormat);
  if (format !== 0 && format !== 1 && format !== 2) format = 2;
  list = list || [];
  from = String(from || '').toUpperCase();
  to = String(to || '').toUpperCase();
  var rows = [];
  list.slice(0, 8).forEach(function (journey) {
    var fromStation = stationLogic.findStation(stations, journey.from);
    var toStation = stationLogic.findStation(stations, journey.to);
    var fromName = fromStation ? fromStation.name : (journey.fromName || journey.from);
    var toName = toStation ? toStation.name : (journey.toName || journey.to);
    var codes = journey.from + ' > ' + journey.to;
    var names = fromName + ' > ' + toName;
    rows.push(choiceRow(format === 0 ? names : codes, format === 2 ? names : '',
      journey.from, journey.to, fromName, toName));
  });
  if (kind === 4) {
    var saved = false;
    for (var i = 0; i < list.length; i++) {
      if (String(list[i].from || '').toUpperCase() === from &&
          String(list[i].to || '').toUpperCase() === to) {
        saved = true;
        break;
      }
    }
    if (from && to && !saved) {
      rows.push(choiceRow('Save current journey', 'Add current route', '__save', '', '', ''));
    }
    if (list.length) {
      rows.push(choiceRow('Delete favourite', 'Remove a saved route', '__delete', '', '', ''));
    }
  }
  sendChoices(kind, rows, 10);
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

function cacheTrackerServices(services, from, to) {
  trackerServices = services;
  trackerFrom = String(from || '').toUpperCase();
  trackerTo = String(to || '').toUpperCase();
}

function cachedTrackerService(from, to, serviceId) {
  if (trackerFrom !== String(from || '').toUpperCase() || trackerTo !== String(to || '').toUpperCase()) return null;
  return railLogic.findService(trackerServices, serviceId);
}

function formatTime(value, clock12) {
  if (!clock12 || !/^\d\d:\d\d$/.test(value || '')) return value || '--:--';
  var hour = Number(value.slice(0, 2));
  var suffix = hour < 12 ? 'am' : 'pm';
  hour = hour % 12;
  if (hour === 0) hour = 12;
  return hour + ':' + value.slice(3, 5) + suffix;
}

function departureLimit(value) {
  var number = Number(value);
  return number === 5 || number === 8 || number === 10 || number === 15 || number === 20 ?
    number : MAX_DEPARTURES;
}

function serviceStatus(service, clock12) {
  if (service.isCancelled || service.etd === 'Cancelled') return 'Cancelled';
  if (trainLogic.minutesFromMidnight(service.etd) !== null && service.etd !== service.std) {
    return 'Exp ' + formatTime(service.etd, clock12);
  }
  if (service.etd && service.etd !== 'On time') return formatTime(service.etd, clock12);
  return 'On time';
}

function timeStatus(info, clock12) {
  if (info.cancelled || info.expected === 'Cancelled') return 'Cancelled';
  if (info.expected && info.scheduled && info.expected !== info.scheduled) {
    return 'Exp ' + formatTime(info.expected, clock12);
  }
  return 'On time';
}

function departureRows(services, to, limit, clock12) {
  return services.slice(0, departureLimit(limit)).map(function (service) {
    return [
      field(formatTime(service.std, clock12)),
      field(locationName(service.destination) || to),
      field(serviceStatus(service, clock12)),
      field(service.serviceID || ''),
      field(service.platform || '')
    ].join('\t');
  });
}

function getDepartures(from, to, sortExpected, clock12, count) {
  from = String(from || '').toUpperCase();
  to = String(to || '').toUpperCase();
  if (!from || !to) {
    sendError('Set start and end stations on the watch or in Settings');
    return;
  }
  journeyStore.addRecentJourney(localStorage, from, to);
  fetchBoard(railLogic.boardPath(from, to, false), function (error, data) {
    if (error) {
      sendError(error);
      return;
    }
    var now = nowMinutes();
    var services = servicesFrom(data).filter(function (service) {
      return railLogic.reachesDestination(service, to);
    }).sort(function (a, b) {
      var aValue = sortExpected && trainLogic.minutesFromMidnight(a.etd) !== null ? a.etd : a.std;
      var bValue = sortExpected && trainLogic.minutesFromMidnight(b.etd) !== null ? b.etd : b.std;
      var aTime = trainLogic.minutesUntil(aValue, now);
      var bTime = trainLogic.minutesUntil(bValue, now);
      if (aTime === null) aTime = 100000;
      if (bTime === null) bTime = 100000;
      return aTime - bTime;
    });
    cacheServices(services, from, to);
    if (!services.length) {
      sendError('No direct trains in the next 2 hrs');
      return;
    }
    var rows = departureRows(services, to, count, clock12);
    send({ Command: 'departures', Rows: rows.join('\n') });
  });
}

function getJourneyStatus(from, to, clock12, count) {
  from = String(from || '').toUpperCase();
  to = String(to || '').toUpperCase();
  if (!from || !to) {
    sendError('Set start and end stations first');
    return;
  }
  fetchBoard(railLogic.boardPath(from, to, true), function (error, data) {
    if (error) {
      sendError(error);
      return;
    }
    var now = nowMinutes();
    var services = servicesFrom(data).filter(function (service) {
      return railLogic.hasDeparted(service, now) && railLogic.reachesDestination(service, to);
    }).sort(function (a, b) {
      var aTime = trainLogic.minutesUntil(a.std, now);
      var bTime = trainLogic.minutesUntil(b.std, now);
      if (aTime === null) aTime = -100000;
      if (bTime === null) bTime = -100000;
      return bTime - aTime;
    });
    cacheTrackerServices(services, from, to);
    if (!services.length) {
      sendError('No departed trains in the last 2 hrs');
      return;
    }
    send({
      Command: 'departures',
      ArgSeq: 1,
      Rows: departureRows(services, to, count, clock12).join('\n')
    });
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

function fetchTrackerService(from, to, serviceId, callback) {
  var cached = cachedTrackerService(from, to, serviceId);
  if (cached) {
    callback(null, cached);
    return;
  }
  fetchBoard(railLogic.boardPath(from, to, true), function (error, data) {
    if (error) {
      callback(error, null);
      return;
    }
    var services = servicesFrom(data);
    cacheTrackerServices(services, from, to);
    callback(null, railLogic.findService(services, serviceId));
  });
}

function sendTrain(command, service, from, to, clock12) {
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
    DepSched: formatTime(summary.departure.scheduled, clock12),
    DepExpected: formatTime(summary.departure.expected, clock12),
    DepStatus: timeStatus(summary.departure, clock12),
    ArrSched: formatTime(summary.arrival.scheduled, clock12),
    ArrExpected: formatTime(summary.arrival.expected, clock12),
    ArrStatus: timeStatus(summary.arrival, clock12)
  };
  if (summary.carriages !== null) message.Carriages = summary.carriages;
  var calls = trainLogic.callingPointRows(service, from, to, 12).map(function (call) {
    return [
      field(call.crs),
      field(call.name),
      field(formatTime(call.scheduled, clock12)),
      field(formatTime(call.expected, clock12))
    ].join('\t');
  }).join('\n');
  if (calls) message.Calls = calls;
  if (summary.departure.minutesUntil !== null) message.DepCountdown = summary.departure.minutesUntil;
  if (summary.arrival.minutesUntil !== null) message.ArrCountdown = summary.arrival.minutesUntil;
  // [recon] the watch distinguishes the pinned view from the detail view via the
  // Pinned tuple (the binary's messageKeys include "Pinned"); the original may
  // have used a different signal.
  if (command === 'pinned') message.Pinned = 1;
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
    Pebble.showSimpleNotificationOnPebble('UK Rail', text);
  });
}

function pinService(from, to, serviceId, command, clock12) {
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
        Pebble.showSimpleNotificationOnPebble('UK Rail', text);
        send({ Command: 'platform_alert', ErrorText: text });
      });
    } else {
      savedSummary.pinnedDeparturePlatform = summary.departurePlatform;
      savedSummary.pinnedArrivalPlatform = summary.arrivalPlatform;
    }
    if (!isRefresh && previousPin && previousPin.id) deleteTimeline(previousPin);
    pinStore.savePin(localStorage, savedSummary);
    syncTimeline(savedSummary);
    sendTrain('pinned', service, from, to, clock12);
    checkReminders(summary);
  });
}

function targetIndex(payload) {
  return payload.ArgIndex === 1 || payload.ArgIndex === '1' ? 1 : 0;
}

function stationSelected(payload) {
  var target = targetIndex(payload);
  var code = String(payload.ArgFrom || '').toUpperCase();
  var name = payload.ArgName || code;
  if (!code) return;
  journeyStore.addRecentStation(localStorage, { crs: code, name: name });
  var station = stationLogic.findStation(stations, code);
  send({
    Command: 'station_resolved',
    ArgIndex: target,
    ResolvedCode: code,
    ResolvedName: station ? station.name : name
  });
}

function nearestStations(payload) {
  var target = targetIndex(payload);
  if (typeof navigator === 'undefined' || !navigator.geolocation) {
    sendError('Location unavailable');
    return;
  }
  navigator.geolocation.getCurrentPosition(function (position) {
    var choices = stationLogic.nearest(stations, position.coords.latitude,
      position.coords.longitude, 5);
    stationChoices(target + 1, choices);
  }, function () {
    sendError('Location unavailable');
  }, { timeout: 12000, maximumAge: 60000, enableHighAccuracy: false });
}

function searchStations(payload) {
  var target = targetIndex(payload);
  var matches = stationLogic.search(stations, payload.ArgName, 5);
  stationChoices(target + 1, matches);
}

function journeySelected(payload) {
  var from = String(payload.ArgFrom || '').toUpperCase();
  var to = String(payload.ArgTo || '').toUpperCase();
  var fromStation = stationLogic.findStation(stations, from);
  var toStation = stationLogic.findStation(stations, to);
  journeyStore.addRecentJourney(localStorage, from, to,
    fromStation ? fromStation.name : from,
    toStation ? toStation.name : to);
}

function clipText(value, length) {
  value = String(value || '');
  return value.length > length ? value.slice(0, length - 3) + '...' : value;
}

function getJourneyInfo(from, to) {
  from = String(from || '').toUpperCase();
  to = String(to || '').toUpperCase();
  if (!from || !to) {
    sendError('Set start and end stations first');
    return;
  }
  fetchBoard(railLogic.boardPath(from, to, false), function (error, data) {
    if (error) {
      sendError(error);
      return;
    }
    var fromStation = stationLogic.findStation(stations, from);
    var toStation = stationLogic.findStation(stations, to);
    var rows = [];
    var pinned = pinStore.loadPin(localStorage);
    if (pinned) {
      rows.push(choiceRow('Pinned train', pinned.destination || pinned.id || 'View pinned service',
        '__pinned', '', '', ''));
    }
    rows.push(
      choiceRow('Route', (fromStation ? fromStation.name : from) + ' > ' +
        (toStation ? toStation.name : to), '', '', '', '')
    );
    if (data && data.areServicesAvailable === false) {
      rows.push(choiceRow('Service status', 'Services are unavailable', '', '', '', ''));
    }
    var messages = railLogic.disruptionMessages(data);
    if (!messages.length) {
      rows.push(choiceRow('Delays and disruption', 'No reports for this route', '', '', '', ''));
    } else {
      messages.slice(0, 5).forEach(function (text, index) {
        rows.push(choiceRow('Service update ' + (index + 1), clipText(text, 90), '', '', '', ''));
      });
    }
    sendChoices(19, rows);
  });
}

Pebble.addEventListener('appmessage', function (event) {
  var payload = event.payload || {};
  var from = String(payload.ArgFrom || '').toUpperCase();
  var to = String(payload.ArgTo || '').toUpperCase();
  var serviceId = payload.ServiceId || '';
  var settings = getSettings();
  var clock12 = payload.Clock12 === undefined || payload.Clock12 === null || payload.Clock12 === '' ?
    !!settings.Clock12 : !!Number(payload.Clock12);
  var sortExpected = payload.SortEtd === undefined || payload.SortEtd === null || payload.SortEtd === '' ?
    !!settings.SortEtd : !!Number(payload.SortEtd);
  var departureCount = payload.DepCount === undefined || payload.DepCount === null || payload.DepCount === '' ?
    settings.DepCount : payload.DepCount;
  var favouriteFormat = payload.FavCrs === undefined || payload.FavCrs === null || payload.FavCrs === '' ?
    settings.FavCrs : payload.FavCrs;
  switch (payload.Command) {
    case 'departures':
      getDepartures(from, to, sortExpected, clock12, departureCount);
      break;
    case 'journey_status':
      getJourneyStatus(from, to, clock12, departureCount);
      break;
    case 'journey_info':
      getJourneyInfo(from, to);
      break;
    case 'departure_detail': {   // binary-attested (repo called it 'service_detail')
      var detailCallback = function (error, service) {
        if (error) sendError(error);
        else if (!service) sendError('Train is no longer available');
        else sendTrain('detail', service, from, to, clock12);
      };
      if (String(payload.ArgSeq || '0') === '1') fetchTrackerService(from, to, serviceId, detailCallback);
      else fetchService(from, to, serviceId, detailCallback);
      break;
    }
    // [recon] pin/unpin/refresh_pin are NOT attested in the binary's string
    // table; kept so the pinning feature works. The original likely drove
    // pinning phone-side (Pinned tuple pushed to the watch).
    case 'pin':
      pinService(from, to, serviceId, 'pin', clock12);
      break;
    case 'refresh_pin':
      pinService(from, to, serviceId, 'refresh_pin', clock12);
      break;
    case 'unpin':
      deleteTimeline(pinStore.loadPin(localStorage));
      pinStore.clearPin(localStorage);
      send({ Command: 'unpinned' });
      break;
    case 'list_recent_stations':   // binary-attested (repo: 'station_choices')
      stationChoices(targetIndex(payload) + 1, journeyStore.recentStations(localStorage));
      break;
    case 'resolve':   // binary-attested (repo: 'station_selected')
      stationSelected(payload);
      break;
    case 'recent_station_add': {   // binary-attested
      var code = String(payload.ArgFrom || '').toUpperCase();
      if (code) journeyStore.addRecentStation(localStorage, { crs: code, name: payload.ArgName || code });
      break;
    }
    case 'move_favourite': {   // binary-attested
      journeyStore.deleteFavourite(localStorage, from, to);
      journeyStore.addFavourite(localStorage, from, to);
      journeyChoices(4, journeyStore.favourites(localStorage), favouriteFormat, from, to);
      break;
    }
    case 'nearest':
      nearestStations(payload);
      break;
    case 'search':
      searchStations(payload);
      break;
    case 'journey_selected':
      journeySelected(payload);
      break;
    case 'list_recent_journeys':
      journeyChoices(3, journeyStore.recentJourneys(localStorage));
      break;
    case 'list_favourites':
      journeyChoices(String(payload.ArgSeq || '4') === '5' ? 5 : 4,
        journeyStore.favourites(localStorage), favouriteFormat, from, to);
      break;
    case 'save_favourite':
      sendNotice(journeyStore.addFavourite(localStorage, from, to) ? 'Favourite saved' : 'Already saved');
      journeyChoices(4, journeyStore.favourites(localStorage), favouriteFormat, from, to);
      break;
    case 'delete_favourite':
      journeyStore.deleteFavourite(localStorage, from, to);
      journeyChoices(5, journeyStore.favourites(localStorage));
      sendNotice('Favourite removed');
      break;
  }
});

Pebble.addEventListener('webviewclosed', function (event) {
  if (!event.response) return;
  try {
    var settings = JSON.parse(event.response);
    if (settings.FromCode && settings.ToCode) {
      var fromCode = String(settings.FromCode).toUpperCase();
      var toCode = String(settings.ToCode).toUpperCase();
      journeyStore.addRecentStation(localStorage, { crs: fromCode, name: settings.FromName || fromCode });
      journeyStore.addRecentStation(localStorage, { crs: toCode, name: settings.ToName || toCode });
      journeyStore.addRecentJourney(localStorage, fromCode, toCode,
        settings.FromName || fromCode, settings.ToName || toCode);
      send({
        Command: 'route',
        FromCode: fromCode,
        ToCode: toCode,
        FromName: settings.FromName || fromCode,
        ToName: settings.ToName || toCode
      });
    }
  } catch (error) {
    console.log('UK Rail settings response was not JSON');
  }
});

Pebble.addEventListener('ready', function () {
  console.log('UK Rail JS ready');
});
