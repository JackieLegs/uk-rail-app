'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

function loadLogic() {
  try {
    return require('../src/pkjs/common/train_logic.js');
  } catch (error) {
    assert.fail(`Train logic is unavailable: ${error.message}`);
  }
}

test('callingPointTime prefers an actual time over an estimate', () => {
  const logic = loadLogic();
  const cp = { st: '09:04', et: '09:11', at: '09:09' };
  assert.deepEqual(logic.callingPointTime(cp), {
    scheduled: '09:04',
    expected: '09:09',
    actual: true
  });
});

test('callingPointTime preserves a cancellation instead of showing the scheduled time', () => {
  const logic = loadLogic();
  const cp = { st: '09:04', et: 'Cancelled', isCancelled: true };
  assert.deepEqual(logic.callingPointTime(cp), {
    scheduled: '09:04',
    expected: 'Cancelled',
    actual: false
  });
});

test('callingPointRows lists intermediate stops with scheduled and estimated times', () => {
  const logic = loadLogic();
  const service = {
    subsequentCallingPoints: [{
      callingPoint: [
        { crs: 'PAD', locationName: 'London Paddington', st: '08:00', et: '08:01' },
        { crs: 'BDS', locationName: 'Bond Street', st: '08:37', et: '08:40' },
        { crs: 'ABW', locationName: 'Abbey Wood', st: '09:04', et: '09:12' }
      ]
    }]
  };
  assert.deepEqual(logic.callingPointRows(service, 'PAD', 'ABW', 10), [
    { crs: 'BDS', name: 'Bond Street', scheduled: '08:37', expected: '08:40' }
  ]);
});

test('serviceSummary builds departure and arrival countdowns for one service', () => {
  const logic = loadLogic();
  const service = {
    serviceID: '12094989PADTLL__',
    std: '08:34',
    etd: '08:37',
    platform: 'A',
    operator: 'Elizabeth Line',
    destination: [{ locationName: 'Abbey Wood', crs: 'ABW' }],
    subsequentCallingPoints: [{
      callingPoint: [
        { locationName: 'Bond Street', crs: 'BDS', st: '08:37', et: '08:40' },
        { locationName: 'Abbey Wood', crs: 'ABW', st: '09:04', et: '09:12' }
      ]
    }]
  };

  const summary = logic.serviceSummary(service, 'PAD', 'ABW', 510);
  assert.equal(summary.id, service.serviceID);
  assert.equal(summary.destination, 'Abbey Wood');
  assert.deepEqual(summary.departure, {
    scheduled: '08:34', expected: '08:37', actual: false,
    cancelled: false, minutesUntil: 7
  });
  assert.deepEqual(summary.arrival, {
    scheduled: '09:04', expected: '09:12', actual: false,
    cancelled: false, minutesUntil: 42
  });
});

test('minutesUntil handles a service crossing midnight', () => {
  const logic = loadLogic();
  assert.equal(logic.minutesUntil('00:10', 23 * 60 + 45), 25);
  assert.equal(logic.minutesUntil('23:55', 5), -10);
});

test('formatCountdown labels future, due, departed, and unknown times', () => {
  const logic = loadLogic();
  assert.equal(logic.formatCountdown(12, 'departure'), 'Due in 12 min');
  assert.equal(logic.formatCountdown(1, 'departure'), 'Due in 1 min');
  assert.equal(logic.formatCountdown(0, 'departure'), 'Due now');
  assert.equal(logic.formatCountdown(-3, 'departure'), 'Departed 3 min ago');
  assert.equal(logic.formatCountdown(-1, 'arrival'), 'Arrived 1 min ago');
  assert.equal(logic.formatCountdown(null, 'arrival'), 'Time unknown');
});

test('shouldRemind only fires inside the reminder window', () => {
  const logic = loadLogic();
  assert.equal(logic.shouldRemind(5, 5), true);
  assert.equal(logic.shouldRemind(0, 5), true);
  assert.equal(logic.shouldRemind(6, 5), false);
  assert.equal(logic.shouldRemind(-1, 5), false);
  assert.equal(logic.shouldRemind(null, 5), false);
  assert.equal(logic.shouldRemind(8, 10), true);
});
