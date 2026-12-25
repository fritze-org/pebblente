'use strict';

// The published file and the sync link, see docs/format.md. Nothing here knows where the codes
// come from.

var bytes = require('./bytes');
var gcm = require('./gcm');

var HEADER = 'totp-sync:1';
var MAX_CODES = 100;
var MAX_TEXT = 48;
var MAX_KEY = 64;

// Returns {url, key}, or null if the link is not valid. The key never becomes part of the URL.
exports.parseLink = function(text) {
  var match = /^(https:\/\/[^\s\/?#@\\]+(?:[\/?][^\s#]*)?)#([A-Za-z0-9_-]{43})$/i.exec(text);
  var key = match && bytes.fromBase64url(match[2]);
  return key ? {url: match[1], key: key} : null;
};

function isWhole(value, low, high) {
  return typeof value === 'number' && value % 1 === 0 && value >= low && value <= high;
}

// Returns the UTF-8 bytes of a text within the limits, else null.
function textField(value, low) {
  if (typeof value !== 'string') {
    return null;
  }
  var encoded = bytes.fromText(value);
  return encoded.length >= low && encoded.length <= MAX_TEXT ? encoded : null;
}

// Returns the record for the watch, see docs/protocol.md, or null if a field is not valid.
function packCode(code) {
  if (typeof code !== 'object' || code === null || typeof code.key !== 'string') {
    return null;
  }
  var key = bytes.fromBase64url(code.key);
  var name = textField(code.name, 1);
  var user = textField(code.user, 0);
  if (!key || key.length < 1 || key.length > MAX_KEY || !name || !user ||
      (code.digits !== 6 && code.digits !== 8) || !isWhole(code.period, 1, 255)) {
    return null;
  }
  return [code.digits, code.period, key.length, name.length, user.length].concat(key, name, user);
}

function failure(reason) {
  return {error: reason};
}

// Checks, decrypts and validates a file. Returns {ts, revision, records} or {error}, where the
// error is 'format', 'key' or 'content'.
exports.openFile = function(text, key) {
  var match = /^totp-sync:1:([A-Za-z0-9_-]{16}):([A-Za-z0-9_-]+)\n?$/.exec(text);
  var iv = match && bytes.fromBase64url(match[1]);
  var sealed = match && bytes.fromBase64url(match[2]);
  if (!iv || !sealed || sealed.length < 16) {
    return failure('format');
  }
  var plain = gcm.open(key, iv, bytes.fromText(HEADER), sealed);
  if (!plain) {
    return failure('key');
  }

  var content, records;
  try {
    content = JSON.parse(bytes.toText(plain));
    records = content.codes.map(packCode);
  } catch (e) {
    // The message of the exception could quote the content.
    return failure('content');
  }
  if (!isWhole(content.ts, 0, 9007199254740991) || !Array.isArray(records) ||
      records.length > MAX_CODES || records.indexOf(null) >= 0) {
    return failure('content');
  }
  var tag = sealed.length - 16;
  return {ts: content.ts, revision: sealed.slice(tag, tag + 8), records: records};
};
