'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

function loadRail() {
  try {
    return require('../src/common/rail_logic.js');
  } catch (error) {
    assert.fail(`Rail logic is unavailable: ${error.message}`);
  }
}

test('boardPath requests a detailed route board and optionally includes history', () => {
  const rail = loadRail();
  assert.equal(
    rail.boardPath('PAD', 'ABW', false),
    '/GetDepBoardWithDetails/PAD?numRows=20&timeWindow=120&filterCrs=ABW&filterType=to'
  );
  assert.equal(
    rail.boardPath('PAD', 'ABW', true),
    '/GetDepBoardWithDetails/PAD?numRows=20&timeWindow=120&filterCrs=ABW&filterType=to&timeOffset=-120'
  );
});

test('findService selects the exact National Rail serviceID', () => {
  const rail = loadRail();
  const services = [{ serviceID: 'first' }, { serviceID: 'wanted' }];
  assert.strictEqual(rail.findService(services, 'wanted'), services[1]);
  assert.equal(rail.findService(services, 'missing'), null);
});

test('reachesDestination checks the destination and calling points', () => {
  const rail = loadRail();
  const service = {
    destination: [{ crs: 'ABW' }],
    subsequentCallingPoints: [{ callingPoint: [{ crs: 'BDS' }, { crs: 'ABW' }] }]
  };
  assert.equal(rail.reachesDestination(service, 'ABW'), true);
  assert.equal(rail.reachesDestination(service, 'BDS'), true);
  assert.equal(rail.reachesDestination(service, 'PAD'), false);
  assert.equal(rail.reachesDestination({ destination: [{ crs: 'ABW' }] }, 'PAD'), true);
});
