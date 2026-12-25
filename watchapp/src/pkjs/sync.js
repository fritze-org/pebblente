'use strict';

var format = require('./format');
var settings = require('./settings');
var watch = require('./watch');

var REQUEST_TIMEOUT_MS = 15000;
// Far more than 100 codes need.
var MAX_FILE_LENGTH = 200000;
var NO_REVISION = [0, 0, 0, 0, 0, 0, 0, 0];

// What the user can do about each problem. None of these texts contains the link or its parts.
var ADVICE = {
  'link': 'The sync link is not valid. Copy the whole link that "publish.py link" prints and ' +
    'save it again. It starts with https://',
  'network': 'The server did not answer. Check the phone\'s connection, the address in the sync ' +
    'link and the server, then save the settings again.',
  'timeout': 'The server took too long to answer. Try again later.',
  'missing': 'The server has no file at this address. Run "publish.py run" on the server and ' +
    'check that the sync link is the current one.',
  'status': 'The server refused the request. Check its configuration.',
  'format': 'The server sent something that is not a TOTP Sync file, or one for another version ' +
    'of this app. Check the address, or update the app and publish.py.',
  'key': 'The file does not fit the key in the sync link. Copy the link again.',
  'content': 'The published file has invalid content. Update publish.py and run it again.',
  'old': 'The server sent an older list than before, so it was not used. Run "publish.py run" ' +
    'on the server.',
  'storage': 'The phone could not keep the list, so it was not used. Free some storage on the ' +
    'phone, then save the settings again.',
  'too large': 'The list is too large for this watch. Publish fewer codes.',
  'failed': 'The watch could not store the list. Open the app on the watch to try again.',
  'no answer': 'The watch did not answer. Open the app on the watch to try again.'
};

var current = 0;  // number of the newest run; all others have to stop
var request = null;

function download(url, done) {
  var finished = false;
  var xhr = new XMLHttpRequest();
  function finish(error, text) {
    if (!finished) {
      finished = true;
      clearTimeout(timer);
      done(error, text);
    }
  }
  // Not every phone app supports the timeout property.
  var timer = setTimeout(function() {
    finish('timeout');
    xhr.abort();
  }, REQUEST_TIMEOUT_MS);
  xhr.onload = function() {
    if (xhr.status === 404) {
      finish('missing');
    } else if (xhr.status !== 200) {
      finish('status');
    } else {
      finish(null, xhr.responseText);
    }
  };
  xhr.onerror = function() { finish('network'); };
  xhr.ontimeout = function() { finish('timeout'); };
  try {
    xhr.open('GET', url, true);
    xhr.timeout = REQUEST_TIMEOUT_MS;
    xhr.send();
  } catch (e) {
    finish('network');
  }
  return xhr;
}

// The last accepted file of this link, which is the one that its key opens, or null.
function openCached(link) {
  var files = settings.cachedFiles(link.url);
  for (var i = 0; i < files.length; i++) {
    var opened = format.openFile(files[i], link.key);
    if (!opened.error) {
      opened.file = files[i];
      return opened;
    }
  }
  return null;
}

// Decides which list the watch should have. Calls done(error, list); there can be both, since
// the last accepted list remains in force if there is no new one.
function findList(link, isCurrent, done) {
  request = download(link.url, function(error, text) {
    if (!isCurrent()) {
      return;  // the link may have changed: this answer must not even be kept
    }
    request = null;
    var known = openCached(link);
    if (error) {
      return done(error, known);
    }
    if (typeof text !== 'string' || text.length > MAX_FILE_LENGTH) {
      return done('format', known);
    }
    var opened = format.openFile(text, link.key);
    if (opened.error) {
      return done(opened.error, known);
    }
    if (known && opened.ts < known.ts) {
      return done('old', known);
    }
    try {
      settings.cacheFile(link.url, text, opened.ts, known && known.file);
    } catch (e) {
      return done('storage', known);  // without its time, an older file could replace it later
    }
    done(null, opened);
  });
}

// Compares the server, the phone and the watch and updates the watch. If the user is waiting for
// the result, problems are also shown on the watch.
exports.run = function(userIsWaiting) {
  var run = ++current;
  function isCurrent() {
    return run === current;
  }
  if (request) {
    request.abort();
    request = null;
  }

  var reported = false;
  function report(problem) {
    console.log('Sync: ' + problem);
    if (userIsWaiting && !reported) {
      reported = true;
      Pebble.showSimpleNotificationOnPebble('TOTP Sync', ADVICE[problem]);
    }
  }

  var revision;
  var list;
  var watchReady = false;
  var listReady = false;
  function deliver() {
    if (!watchReady || !listReady) {
      return;
    }
    if (!list && settings.isCleared()) {
      list = {revision: NO_REVISION, records: []};  // the wipe has not reached the watch yet
    }
    if (!list) {
      return;
    }
    if (revision && revision.join() === list.revision.join()) {
      console.log('Sync: the watch is up to date');
      settings.clearDone();
      return;
    }
    watch.sendList(list.revision, list.records, isCurrent, function(result) {
      if (result === 'stored') {
        console.log('Sync: stored ' + list.records.length + ' codes');
        settings.clearDone();
      } else {
        report(result);
        if (result !== 'no answer' && list.records.length > 0 && settings.isCleared()) {
          list = null;
          deliver();
        }
      }
    });
  }

  watch.askState(isCurrent, function(answer) {
    if (answer === undefined) {
      report('no answer');
      return;
    }
    revision = answer;
    watch.sendPrefs(settings.prefs(), isCurrent, function(success) {
      if (!success) {
        report('no answer');
        return;
      }
      watchReady = true;
      deliver();
    });
  });

  var text = settings.link();
  if (text === '') {
    listReady = true;
    deliver();
    return;
  }
  var link = format.parseLink(text);
  if (!link) {
    report('link');
    listReady = true;
    deliver();
    return;
  }
  findList(link, isCurrent, function(error, found) {
    if (error) {
      report(error);
    }
    list = found;
    listReady = true;
    deliver();
  });
};
