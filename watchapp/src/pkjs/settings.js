'use strict';

// The settings page and what is stored on the phone:
//   clay-settings    the values of the settings page, but not the sync link (written by Clay)
//   totp-sync-link   the sync link
//   totp-sync-files  the last accepted file of each of the last links, still encrypted, with
//                    its address and time; the newest first
//   totp-sync-clear  set when saved without a link, until the watch has the state of a new link

var Clay = require('@rebble/clay');
var format = require('./format');
var page = require('./page');

var LINK = 'totp-sync-link';
var FILES = 'totp-sync-files';
var MAX_FILES = 5;
var CLEARED = 'totp-sync-clear';
var TIMEOUTS = [0, 30, 60, 120, 300];

// Clay would send all values to the watch by itself, including the link.
var clay = new Clay(page('none'), null, {autoHandleEvents: false});

function readObject(name) {
  try {
    var value = JSON.parse(localStorage.getItem(name));
    return typeof value === 'object' && value !== null ? value : {};
  } catch (e) {
    return {};
  }
}

function trimmed(text) {
  return text.replace(/^\s+|\s+$/g, '');
}

function restore(name, value) {
  if (value !== null) {
    localStorage.setItem(name, value);
  } else {
    localStorage.removeItem(name);
  }
}

// Returns the saved link, or an empty text.
exports.link = function() {
  var values = readObject('clay-settings');
  if (typeof values.link === 'string') {
    // Only version 1.0.0 leaves it there, so it is the newest choice, also if it is empty.
    var newest = trimmed(values.link);
    try {
      restore(LINK, newest || null);
      delete values.link;
      localStorage.setItem('clay-settings', JSON.stringify(values));
    } catch (e) {
      return newest;  // no space; the next call tries again
    }
  }
  return localStorage.getItem(LINK) || '';
};

// The page only learns whether there is a link. Clay adds the content of clay-settings to it, so
// there is no page, but null, if the phone could not remove the link from there.
exports.pageUrl = function() {
  var link = exports.link();
  if (typeof readObject('clay-settings').link === 'string') {
    return null;
  }
  clay.config = page(link === '' ? 'none' : format.parseLink(link) ? 'saved' : 'invalid');
  return clay.generateUrl();
};

exports.prefs = function() {
  var values = readObject('clay-settings');
  var timeout = parseInt(values.timeout, 10);
  return {timeout: TIMEOUTS.indexOf(timeout) < 0 ? 0 : timeout, wrap: values.wrap === true};
};

// Stores the answer of the settings page. Returns false if it cannot be read or stored.
exports.save = function(response) {
  var link = exports.link();
  var stored = localStorage.getItem('clay-settings');
  try {
    clay.getSettings(response, false);
    var values = readObject('clay-settings');
    if (typeof values.link !== 'string') {
      throw new Error('no link');  // not from our page
    }
    // An empty field keeps the saved link, because the page does not show it.
    var next = values.remove === true ? '' : trimmed(values.link) || link;
    delete values.link;
    delete values.remove;  // else the switch would still be on the next time
    localStorage.setItem('clay-settings', JSON.stringify(values));
    restore(LINK, next || null);
  } catch (e) {
    restore('clay-settings', stored);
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
