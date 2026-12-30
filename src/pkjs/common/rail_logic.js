'use strict';

var trainLogic = require('./train_logic.js');

function boardPath(from, to, includeHistory) {
  var path = '/GetDepBoardWithDetails/' + encodeURIComponent(from) +
    '?numRows=20&timeWindow=120';
  if (to) path += '&filterCrs=' + encodeURIComponent(to) + '&filterType=to';
  if (includeHistory) path += '&timeOffset=-120';
  return path;
}

function findService(services, serviceId) {
  for (var i = 0; i < (services || []).length; i++) {
    if (services[i].serviceID === serviceId) return services[i];
  }
  return null;
}

function reachesDestination(service, to) {
  var destination = service && service.destination;
  if (Array.isArray(destination)) destination = destination[0];
  var destinationCrs = destination && String(destination.crs || '').toUpperCase();
  if (destinationCrs === String(to || '').toUpperCase()) return true;
  var points = trainLogic.callingPoints(service);
  for (var i = 0; i < points.length; i++) {
    if (String(points[i].crs || '').toUpperCase() === String(to || '').toUpperCase()) return true;
  }
  // Darwin occasionally omits calling points. Give that service the benefit of
  // the doubt rather than hiding every train on the route.
  return points.length === 0;
}

function stripHtml(value) {
  return String(value || '')
    .replace(/<br\s*\/?>/gi, ' ')
    .replace(/<[^>]*>/g, '')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
    .replace(/\s+/g, ' ')
    .trim();
}

function disruptionMessageText(value) {
  if (typeof value === 'string') return stripHtml(value);
  if (!value) return '';
  return stripHtml(value.Value || value.value || value.text || value.$text || '');
}

function disruptionMessages(data) {
  var messages = data && data.nrccMessages;
  var list = messages && messages.message;
  if (!list) return [];
  if (!Array.isArray(list)) list = [list];
  var result = [];
  list.forEach(function (item) {
    var text = disruptionMessageText(item);
    if (text) result.push(text);
  });
  return result;
}

function hasDeparted(service, now) {
  var target = trainLogic.minutesFromMidnight(service && service.std);
  if (target === null || typeof now !== 'number' || now < 0) return false;
  var difference = target - now;
  if (difference > 720) difference -= 1440;
  return difference <= 0;
}

module.exports = {
  boardPath: boardPath,
  findService: findService,
  reachesDestination: reachesDestination,
  hasDeparted: hasDeparted,
  disruptionMessages: disruptionMessages
};
