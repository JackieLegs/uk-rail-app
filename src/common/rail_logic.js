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

module.exports = {
  boardPath: boardPath,
  findService: findService,
  reachesDestination: reachesDestination
};
