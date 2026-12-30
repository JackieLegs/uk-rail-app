'use strict';

function isTime(value) {
  return /^\d\d:\d\d$/.test(value || '');
}

function callingPointTime(cp) {
  if (!cp) return { scheduled: '', expected: '', actual: false };
  if (isTime(cp.at)) {
    return { scheduled: cp.st || '', expected: cp.at, actual: true };
  }
  if (cp.et === 'Cancelled' || cp.isCancelled) {
    return { scheduled: cp.st || '', expected: 'Cancelled', actual: false };
  }
  return { scheduled: cp.st || '', expected: isTime(cp.et) ? cp.et : (cp.st || ''), actual: false };
}

function minutesFromMidnight(value) {
  if (!isTime(value)) return null;
  return parseInt(value.slice(0, 2), 10) * 60 + parseInt(value.slice(3, 5), 10);
}

function minutesUntil(value, now) {
  var target = minutesFromMidnight(value);
  if (target === null || typeof now !== 'number' || now < 0) return null;
  var diff = target - now;
  if (diff < -720) diff += 1440;
  if (diff > 720) diff -= 1440;
  return diff;
}

function locationName(field) {
  var loc = field;
  if (Array.isArray(loc)) loc = loc[0];
  if (loc && loc.location) loc = Array.isArray(loc.location) ? loc.location[0] : loc.location;
  return loc ? (loc.locationName || loc.crs || '') : '';
}

function callingPoints(service) {
  var group = service && service.subsequentCallingPoints;
  if (!group) return [];
  if (Array.isArray(group)) group = group[0];
  if (group && group.callingPointList) group = group.callingPointList;
  if (group && group.callingPoint) group = group.callingPoint;
  if (!group) return [];
  return Array.isArray(group) ? group : [group];
}

function findCallingPoint(service, crs) {
  var points = callingPoints(service);
  for (var i = 0; i < points.length; i++) {
    if (String(points[i].crs || '').toUpperCase() === String(crs || '').toUpperCase()) return points[i];
  }
  return null;
}

function platformText(value) {
  return value === undefined || value === null ? '' : String(value);
}

function callingPointPlatform(cp, fallback) {
  if (cp) {
    if (cp.platform !== undefined && cp.platform !== null && cp.platform !== '') {
      return String(cp.platform);
    }
    if (cp.platformName !== undefined && cp.platformName !== null && cp.platformName !== '') {
      return String(cp.platformName);
    }
  }
  return platformText(fallback);
}

function platformChanges(previous, current) {
  if (!previous || !current) return [];
  var changes = [];
  [
    { key: 'departurePlatform', fallback: 'platform', station: 'start', crs: 'from' },
    { key: 'arrivalPlatform', station: 'end', crs: 'to' }
  ].forEach(function (item) {
    var before = platformText(previous[item.key]);
    if (!before && item.fallback) before = platformText(previous[item.fallback]);
    var after = platformText(current[item.key]);
    if (!after && item.fallback) after = platformText(current[item.fallback]);
    if (before && after && before !== after) {
      changes.push({
        station: item.station,
        crs: current[item.crs] || previous[item.crs] || '',
        from: before,
        to: after
      });
    }
  });
  return changes;
}

function callingPointRows(service, from, to, limit) {
  var start = String(from || '').toUpperCase();
  var end = String(to || '').toUpperCase();
  var rows = [];
  callingPoints(service).forEach(function (cp) {
    var crs = String(cp && cp.crs || '').toUpperCase();
    if (!crs || crs === start || crs === end) return;
    var time = callingPointTime(cp);
    rows.push({
      crs: crs,
      name: cp && cp.locationName ? cp.locationName : '',
      scheduled: time.scheduled,
      expected: time.expected
    });
  });
  return rows.slice(0, limit || 10);
}

function carriageCount(service) {
  var coaches = service && service.formation && service.formation.coaches;
  return Array.isArray(coaches) ? coaches.length : null;
}

function withCountdown(info, now) {
  info.minutesUntil = minutesUntil(info.expected, now);
  return info;
}

function serviceSummary(service, from, to, now) {
  if (!service) return null;
  var startCp = findCallingPoint(service, from);
  var endCp = findCallingPoint(service, to);
  var departure = startCp ? callingPointTime(startCp) : callingPointTime({
    st: service.std, et: service.etd
  });
  var arrival = endCp ? callingPointTime(endCp) : callingPointTime({});
  departure.cancelled = !!(startCp ? (startCp.isCancelled || startCp.et === 'Cancelled')
                                   : (service.isCancelled || service.etd === 'Cancelled'));
  arrival.cancelled = !!(endCp && (endCp.isCancelled || endCp.et === 'Cancelled'));
  withCountdown(departure, now);
  withCountdown(arrival, now);
  var departurePlatform = callingPointPlatform(startCp, service.platform || service.departurePlatform);
  var arrivalPlatform = callingPointPlatform(endCp, service.arrivalPlatform || service.destinationPlatform);
  return {
    id: service.serviceID || '',
    from: String(from || '').toUpperCase(),
    to: String(to || '').toUpperCase(),
    destination: locationName(service.destination),
    operator: service.operator || '',
    platform: departurePlatform,
    departurePlatform: departurePlatform,
    arrivalPlatform: arrivalPlatform,
    carriages: carriageCount(service),
    departure: departure,
    arrival: arrival,
    cancelled: departure.cancelled || arrival.cancelled
  };
}

function formatCountdown(minutes, noun) {
  if (minutes === null || minutes === undefined || isNaN(minutes)) return 'Time unknown';
  if (minutes === 0) return 'Due now';
  if (minutes > 0) return 'Due in ' + minutes + ' min';
  var past = minutes === -1 ? 1 : -minutes;
  return (noun === 'arrival' ? 'Arrived ' : 'Departed ') + past + ' min ago';
}

function shouldRemind(minutes, leadMinutes) {
  return typeof minutes === 'number' && isFinite(minutes) &&
    minutes >= 0 && minutes <= leadMinutes;
}

module.exports = {
  callingPointTime: callingPointTime,
  minutesFromMidnight: minutesFromMidnight,
  minutesUntil: minutesUntil,
  formatCountdown: formatCountdown,
  shouldRemind: shouldRemind,
  carriageCount: carriageCount,
  platformChanges: platformChanges,
  callingPoints: callingPoints,
  callingPointRows: callingPointRows,
  findCallingPoint: findCallingPoint,
  serviceSummary: serviceSummary
};
