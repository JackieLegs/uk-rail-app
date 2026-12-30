'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

function loadRail() {
  try {
    return require('../src/pkjs/common/rail_logic.js');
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

test('hasDeparted identifies services that have already left', () => {
  const rail = loadRail();
  assert.equal(rail.hasDeparted({ std: '08:34' }, 9 * 60), true);
  assert.equal(rail.hasDeparted({ std: '09:34' }, 9 * 60), false);
  assert.equal(rail.hasDeparted({ std: '00:10' }, 23 * 60 + 45), true);
  assert.equal(rail.hasDeparted({ std: 'not-a-time' }, 9 * 60), false);
});

test('disruptionMessages extracts readable National Rail notices', () => {
  const rail = loadRail();
  assert.deepEqual(rail.disruptionMessages({
    nrccMessages: { message: [{ Value: '<b>Unexpected</b> delay<br/>at PAD' }] }
  }), ['Unexpected delay at PAD']);
  assert.deepEqual(rail.disruptionMessages({
    nrccMessages: { message: { Value: 'A & B' } }
  }), ['A & B']);
  assert.deepEqual(rail.disruptionMessages({ nrccMessages: null }), []);
});
