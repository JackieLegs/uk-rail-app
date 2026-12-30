'use strict';

function upper(value) {
  return String(value || '').toUpperCase();
}

function findStation(stations, crs) {
  var wanted = upper(crs);
  for (var i = 0; i < (stations || []).length; i++) {
    if (upper(stations[i][0]) === wanted) {
      return { crs: upper(stations[i][0]), name: stations[i][1] };
    }
  }
  return null;
}

function searchScore(station, query) {
  var crs = upper(station[0]).toLowerCase();
  var name = String(station[1] || '').toLowerCase();
  if (crs === query || name === query) return 0;
  if (crs.indexOf(query) === 0 || name.indexOf(query) === 0) return 1;
  if (name.indexOf(' ' + query) !== -1) return 2;
  if (name.indexOf(query) !== -1) return 3;
  return -1;
}

function search(stations, query, limit) {
  query = String(query || '').trim().toLowerCase();
  if (!query) return [];
  var matches = [];
  (stations || []).forEach(function (station) {
    var score = searchScore(station, query);
    if (score >= 0) matches.push({ station: station, score: score });
  });
  matches.sort(function (a, b) {
    if (a.score !== b.score) return a.score - b.score;
    var aName = String(a.station[1]);
    var bName = String(b.station[1]);
    return aName < bName ? -1 : (aName > bName ? 1 : 0);
  });
  return matches.slice(0, limit || 10).map(function (match) {
    return { crs: upper(match.station[0]), name: match.station[1] };
  });
}

function distanceMiles(lat1, lon1, lat2, lon2) {
  var radius = 3958.8;
  var dLat = (lat2 - lat1) * Math.PI / 180;
  var dLon = (lon2 - lon1) * Math.PI / 180;
  var a = Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(lat1 * Math.PI / 180) * Math.cos(lat2 * Math.PI / 180) *
    Math.sin(dLon / 2) * Math.sin(dLon / 2);
  return radius * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

function nearest(stations, latitude, longitude, limit) {
  if (typeof latitude !== 'number' || typeof longitude !== 'number') return [];
  return (stations || []).map(function (station) {
    return {
      crs: upper(station[0]),
      name: station[1],
      distance: distanceMiles(latitude, longitude, station[2], station[3])
    };
  }).sort(function (a, b) {
    return a.distance - b.distance;
  }).slice(0, limit || 10);
}

module.exports = {
  findStation: findStation,
  search: search,
  nearest: nearest,
  distanceMiles: distanceMiles
};
