'use strict';

function isTime(value) {
  return /^\d\d:\d\d$/.test(value || '');
}

function dateForTime(value, now) {
  if (!isTime(value) || !(now instanceof Date) || isNaN(now.getTime())) return null;
  var parts = value.split(':');
  var date = new Date(now.getTime());
  date.setHours(parseInt(parts[0], 10), parseInt(parts[1], 10), 0, 0);
  var difference = date.getTime() - now.getTime();
  var halfDay = 12 * 60 * 60 * 1000;
  if (difference > halfDay) date.setDate(date.getDate() - 1);
  else if (difference < -halfDay) date.setDate(date.getDate() + 1);
  return date;
}

function pinId(summary, noun) {
  var id = String(summary.id || 'train').replace(/[^A-Za-z0-9_-]/g, '_');
  if (id.length > 40) id = id.slice(0, 40);
  return 'uk-rail-pin-' + id + '-' + noun;
}

function makePin(summary, noun, now) {
  if (!summary) return null;
  var info = noun === 'departure' ? summary.departure : summary.arrival;
  var value = info && isTime(info.expected) ? info.expected : info && info.scheduled;
  var date = dateForTime(value, now);
  if (!date) return null;
  var station = noun === 'departure' ? summary.from : summary.to;
  var platform = noun === 'departure' ? summary.departurePlatform : summary.arrivalPlatform;
  var displayTime = info && (info.expected || info.scheduled) || '';
  return {
    id: pinId(summary, noun),
    time: date.toISOString(),
    duration: 1,
    layout: {
      type: 'genericPin',
      title: (noun === 'departure' ? 'Departure ' : 'Arrival ') + station,
      subtitle: summary.destination || '',
      body: displayTime + (platform ? ' | Platform ' + platform : ''),
      tinyIcon: 'system://images/TIMELINE_CALENDAR'
    }
  };
}

function makePins(summary, now) {
  return [makePin(summary, 'departure', now), makePin(summary, 'arrival', now)]
    .filter(function (pin) { return pin !== null; });
}

function pinIds(summary) {
  if (!summary) return [];
  return [pinId(summary, 'departure'), pinId(summary, 'arrival')];
}

module.exports = {
  makePins: makePins,
  pinIds: pinIds
};
