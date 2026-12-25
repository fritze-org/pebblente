'use strict';

// The settings page and what is stored on the phone:
//   clay-settings    the values of the settings page, the sync link among them (written by Clay)
//   totp-sync-files  the last accepted file of each of the last links, still encrypted, with
//                    its address and time; the newest first
//   totp-sync-clear  set when saved without a link, until the watch has the state of a new link

var Clay = require('@rebble/clay');
var page = require('./page');

var FILES = 'totp-sync-files';
var MAX_FILES = 5;
var CLEARED = 'totp-sync-clear';
var TIMEOUTS = [0, 30, 60, 120, 300];

// Clay would send all values to the watch by itself, including the link.
var clay = new Clay(page, null, {autoHandleEvents: false});

function readObject(name) {
  try {
    var value = JSON.parse(localStorage.getItem(name));
    return typeof value === 'object' && value !== null ? value : {};
  } catch (e) {
    return {};
  }
}

exports.pageUrl = function() {
  return clay.generateUrl();
};

exports.link = function() {
  var link = readObject('clay-settings').link;
  return typeof link === 'string' ? link.replace(/^\s+|\s+$/g, '') : '';
};

exports.prefs = function() {
  var values = readObject('clay-settings');
  var timeout = parseInt(values.timeout, 10);
  return {timeout: TIMEOUTS.indexOf(timeout) < 0 ? 0 : timeout, wrap: values.wrap === true};
};

// Stores the answer of the settings page. Returns false if it cannot be read.
exports.save = function(response) {
  var stored = localStorage.getItem('clay-settings');
  try {
    clay.getSettings(response, false);
    if (typeof readObject('clay-settings').link !== 'string') {
      // Not from our page. A missing link must not count as a cleared one.
      throw new Error('no link');
    }
  } catch (e) {
    if (stored !== null) {
      localStorage.setItem('clay-settings', stored);
    } else {
      localStorage.removeItem('clay-settings');
    }
    return false;
  }
  if (exports.link() === '') {  // even if there was none: the watch may have codes from elsewhere
    localStorage.setItem(CLEARED, '1');
    localStorage.removeItem(FILES);
  }
  return true;
};

exports.isCleared = function() {
  return localStorage.getItem(CLEARED) === '1';
};

// The old codes are gone from the watch. Without a link the wish stays: there may be another watch.
exports.clearDone = function() {
  if (exports.link() !== '') {
    localStorage.removeItem(CLEARED);
  }
};

function cachedFiles() {
  var files = readObject(FILES);
  return !Array.isArray(files) ? [] : files.filter(function(cached) {
    return cached && typeof cached.file === 'string';
  });
}

// Returns the files that were accepted from an address. Each may belong to another key.
exports.cachedFiles = function(url) {
  return cachedFiles().filter(function(cached) {
    return cached.url === url;
  }).map(function(cached) {
    return cached.file;
  });
};

// Keeps a file in place of the previous one of the same link, if there is one. Throws an error if
// the phone cannot store it.
exports.cacheFile = function(url, file, ts, previous) {
  var others = cachedFiles().filter(function(cached) {
    return cached.url !== url || cached.file !== previous;
  });
  localStorage.setItem(FILES, JSON.stringify(
    [{url: url, file: file, ts: ts}].concat(others).slice(0, MAX_FILES)));
};
