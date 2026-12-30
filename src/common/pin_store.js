'use strict';

var PIN_KEY = 'pinnedTrain';

function savePin(storage, pin) {
  storage.setItem(PIN_KEY, JSON.stringify(pin));
  return pin;
}

function loadPin(storage) {
  var raw = storage.getItem(PIN_KEY);
  return raw ? JSON.parse(raw) : null;
}

function clearPin(storage) {
  storage.removeItem(PIN_KEY);
}

module.exports = {
  savePin: savePin,
  loadPin: loadPin,
  clearPin: clearPin
};
