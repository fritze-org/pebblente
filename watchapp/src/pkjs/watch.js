'use strict';

// The phone's side of the protocol in docs/protocol.md.

var KIND = {HELLO: 1, STATE: 2, PREFS: 3, BEGIN: 4, CODE: 5, END: 6, RESULT: 7};
var RESULTS = ['stored', 'too large', 'failed'];

var ATTEMPTS = 4;
var RETRY_MS = 500;
var ACK_TIMEOUT_MS = 5000;
var ANSWER_TIMEOUT_MS = 3000;
var RESULT_TIMEOUT_MS = 15000;

var waiting = {};  // kind of an expected message -> function

// To be called with the payload of every message from the watch.
exports.received = function(payload) {
  var message = payload && payload.MESSAGE;
  if (message && message.length === 10 && waiting[message[0]]) {
    waiting[message[0]](message[1], Array.prototype.slice.call(message, 2));
  }
};

// Sends one message; repeats it if it is not acknowledged. Calls done(true) or done(false) once.
// Stops silently when isCurrent() says that something newer has taken over.
function send(message, isCurrent, done) {
  var attempt = 0;
  function tryOnce() {
    if (!isCurrent()) {
      return;
    }
    attempt++;
    var settled = false;
    function settle(success) {
      if (settled) {
        return;
      }
      settled = true;
      clearTimeout(timer);
      if (!isCurrent()) {
        return;
      }
      if (success || attempt === ATTEMPTS) {
        done(success);
      } else {
        setTimeout(tryOnce, RETRY_MS * attempt);
      }
    }
    var timer = setTimeout(function() { settle(false); }, ACK_TIMEOUT_MS);
    Pebble.sendAppMessage({MESSAGE: message},
                          function() { settle(true); },
                          function() { settle(false); });
  }
  tryOnce();
}

// Asks for the revision on the watch: calls done(revision), with null for none, or
// done(undefined) if there is no answer.
exports.askState = function(isCurrent, done) {
  var attempt = 0;
  var timer;
  function finish(revision) {
    clearTimeout(timer);
    if (waiting[KIND.STATE] === answered) {  // else a newer question is waiting
      delete waiting[KIND.STATE];
    }
    if (isCurrent()) {
      done(revision);
    }
  }
  function ask() {
    attempt++;
    send([KIND.HELLO], isCurrent, function(success) {
      if (waiting[KIND.STATE] !== answered) {
        return;  // the answer was faster than the acknowledgement
      }
      if (!success || attempt === ATTEMPTS) {
        timer = setTimeout(finish, success ? ANSWER_TIMEOUT_MS : 0);
      } else {
        timer = setTimeout(ask, ANSWER_TIMEOUT_MS);
      }
    });
  }
  function answered(stored, revision) {
    finish(stored ? revision : null);
  }
  waiting[KIND.STATE] = answered;
  ask();
};

exports.sendPrefs = function(prefs, isCurrent, done) {
  send([KIND.PREFS, prefs.timeout >> 8, prefs.timeout & 0xff, prefs.wrap ? 1 : 0], isCurrent, done);
};

// Sends a list. Calls done with 'stored', 'too large', 'failed' or 'no answer'.
exports.sendList = function(revision, records, isCurrent, done) {
  var total = records.reduce(function(sum, record) { return sum + record.length; }, 0);
  var messages = [[KIND.BEGIN].concat(revision, [records.length, total >> 8, total & 0xff])];
  records.forEach(function(record, index) {
    messages.push([KIND.CODE, index].concat(record));
  });
  messages.push([KIND.END]);

  var finished = false;
  var timer;
  function finish(result) {
    if (finished) {
      return;
    }
    finished = true;
    clearTimeout(timer);
    if (waiting[KIND.RESULT] === answered) {
      delete waiting[KIND.RESULT];
    }
    if (isCurrent()) {
      done(result);
    }
  }
  function answered(result, about) {
    if (about.join() === revision.join()) {
      finish(RESULTS[result] || 'failed');
    }
  }
  function next() {
    if (finished) {
      return;  // the watch has already refused the list
    }
    if (messages.length === 0) {
      timer = setTimeout(function() { finish('no answer'); }, RESULT_TIMEOUT_MS);
      return;
    }
    send(messages.shift(), isCurrent, function(success) {
      if (success) {
        next();
      } else {
        finish('no answer');
      }
    });
  }
  waiting[KIND.RESULT] = answered;
  next();
};
