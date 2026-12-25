'use strict';

// Conversions between text and arrays of byte values.

var ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';

// Strict base64url without padding. Returns null if the text is anything else, which includes
// unused bits that are not zero.
exports.fromBase64url = function(text) {
  var bytes = [];
  var pending = 0;
  var bits = 0;
  for (var i = 0; i < text.length; i++) {
    var value = ALPHABET.indexOf(text.charAt(i));
    if (value < 0) {
      return null;
    }
    pending = (pending << 6 | value) & 0xffff;
    bits += 6;
    if (bits >= 8) {
      bits -= 8;
      bytes.push(pending >> bits & 0xff);
    }
  }
  return bits < 6 && (pending & (1 << bits) - 1) === 0 ? bytes : null;
};

// UTF-8 to text. Throws an error if the bytes are not valid UTF-8.
exports.toText = function(bytes) {
  var escaped = [];
  for (var i = 0; i < bytes.length; i++) {
    escaped.push((bytes[i] < 16 ? '%0' : '%') + bytes[i].toString(16));
  }
  return decodeURIComponent(escaped.join(''));
};

// Text to UTF-8. Throws an error if the text has half a surrogate pair.
exports.fromText = function(text) {
  var escaped = encodeURIComponent(text);
  var bytes = [];
  for (var i = 0; i < escaped.length; i++) {
    if (escaped.charAt(i) === '%') {
      bytes.push(parseInt(escaped.substr(i + 1, 2), 16));
      i += 2;
    } else {
      bytes.push(escaped.charCodeAt(i));
    }
  }
  return bytes;
};

exports.toHex = function(bytes) {
  return bytes.map(function(value) {
    return (value < 16 ? '0' : '') + value.toString(16);
  }).join('');
};
