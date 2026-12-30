'use strict';

var RECENT_STATIONS_KEY = 'ukRailPinRecentStations';
var RECENT_JOURNEYS_KEY = 'ukRailPinRecentJourneys';
var FAVOURITES_KEY = 'ukRailPinFavourites';
var MAX_ITEMS = 10;

function read(storage, key) {
  try {
    var value = JSON.parse(storage.getItem(key) || '[]');
    return Array.isArray(value) ? value : [];
  } catch (error) {
    return [];
  }
}

function write(storage, key, value) {
  try { storage.setItem(key, JSON.stringify(value)); } catch (error) { /* storage may be unavailable */ }
}

function upper(value) {
  return String(value || '').toUpperCase();
}

function addRecentStation(storage, station) {
  if (!station) return;
  var crs = upper(station.crs || station.code);
  if (!crs) return;
  var item = { crs: crs, name: station.name || crs };
  var list = read(storage, RECENT_STATIONS_KEY).filter(function (entry) {
    return upper(entry.crs) !== crs;
  });
  list.unshift(item);
  write(storage, RECENT_STATIONS_KEY, list.slice(0, MAX_ITEMS));
}

function recentStations(storage) {
  return read(storage, RECENT_STATIONS_KEY);
}

function addRecentJourney(storage, from, to, fromName, toName) {
  from = upper(from);
  to = upper(to);
  if (!from || !to) return;
  var existing = null;
  var list = read(storage, RECENT_JOURNEYS_KEY).filter(function (entry) {
    if (upper(entry.from) === from && upper(entry.to) === to) {
      existing = entry;
      return false;
    }
    return true;
  });
  list.unshift({ from: from, to: to,
    fromName: fromName || (existing && existing.fromName) || from,
    toName: toName || (existing && existing.toName) || to });
  write(storage, RECENT_JOURNEYS_KEY, list.slice(0, MAX_ITEMS));
}

function recentJourneys(storage) {
  return read(storage, RECENT_JOURNEYS_KEY);
}

function favourites(storage) {
  return read(storage, FAVOURITES_KEY);
}

function addFavourite(storage, from, to, fromName, toName) {
  from = upper(from);
  to = upper(to);
  if (!from || !to) return false;
  var list = favourites(storage);
  var exists = false;
  for (var i = 0; i < list.length; i++) {
    if (upper(list[i].from) === from && upper(list[i].to) === to) {
      exists = true;
      break;
    }
  }
  if (exists) return false;
  list.push({ from: from, to: to, fromName: fromName || from, toName: toName || to });
  write(storage, FAVOURITES_KEY, list);
  return true;
}

function deleteFavourite(storage, from, to) {
  from = upper(from);
  to = upper(to);
  var list = favourites(storage).filter(function (entry) {
    return !(upper(entry.from) === from && upper(entry.to) === to);
  });
  write(storage, FAVOURITES_KEY, list);
}

module.exports = {
  addRecentStation: addRecentStation,
  recentStations: recentStations,
  addRecentJourney: addRecentJourney,
  recentJourneys: recentJourneys,
  favourites: favourites,
  addFavourite: addFavourite,
  deleteFavourite: deleteFavourite
};
