'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

function loadStore() {
  try {
    return require('../src/pkjs/common/pin_store.js');
  } catch (error) {
    assert.fail(`Pin store is unavailable: ${error.message}`);
  }
}

function fakeStorage() {
  const values = new Map();
  return {
    getItem: key => values.has(key) ? values.get(key) : null,
    setItem: (key, value) => values.set(key, String(value)),
    removeItem: key => values.delete(key)
  };
}

test('savePin and loadPin round-trip the selected service', () => {
  const store = loadStore();
  const storage = fakeStorage();
  const pin = { id: 'service-1', from: 'PAD', to: 'ABW', destination: 'Abbey Wood' };
  store.savePin(storage, pin);
  assert.deepEqual(store.loadPin(storage), pin);
});

test('clearPin removes the saved service', () => {
  const store = loadStore();
  const storage = fakeStorage();
  store.savePin(storage, { id: 'service-1', from: 'PAD', to: 'ABW' });
  store.clearPin(storage);
  assert.equal(store.loadPin(storage), null);
});
