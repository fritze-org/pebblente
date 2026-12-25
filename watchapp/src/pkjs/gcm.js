'use strict';

// Authenticated decryption with AES-256-GCM, written from the text of NIST SP 800-38D. Section
// numbers refer to that document. Only what the file format needs: 96-bit IV, 128-bit tag.

var aes = require('./aes256');

var ZERO_BLOCK = [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0];

function toWords(bytes, at) {
  var words = [0, 0, 0, 0];
  for (var i = 0; i < 16; i++) {
    words[i >> 2] = words[i >> 2] << 8 | (at + i < bytes.length ? bytes[at + i] : 0);
  }
  return words;
}

// 6.3: X * H is the sum of those V_i for which bit i of X is set. The V_i depend only on H, so
// all 128 are calculated once.
function multiplesOf(h) {
  var v = h;
  var multiples = [];
  for (var i = 0; i < 128; i++) {
    multiples.push(v);
    var carry = v[3] & 1;
    v = [
      v[0] >>> 1 ^ (carry ? 0xe1000000 : 0),
      v[1] >>> 1 | v[0] << 31,
      v[2] >>> 1 | v[1] << 31,
      v[3] >>> 1 | v[2] << 31
    ];
  }
  return multiples;
}

function times(x, multiples) {
  var z = [0, 0, 0, 0];
  for (var i = 0; i < 128; i++) {
    if (x[i >> 5] >>> 31 - (i & 31) & 1) {
      var v = multiples[i];
      z[0] ^= v[0];
      z[1] ^= v[1];
      z[2] ^= v[2];
      z[3] ^= v[3];
    }
  }
  return z;
}

// 6.4 with the padding and the lengths from 7.1. Lengths stay far below 2^32 bits here.
function ghash(multiples, header, ciphertext) {
  var y = [0, 0, 0, 0];
  function add(words) {
    y = times(y.map(function(word, i) { return word ^ words[i]; }), multiples);
  }
  [header, ciphertext].forEach(function(bytes) {
    for (var at = 0; at < bytes.length; at += 16) {
      add(toWords(bytes, at));
    }
  });
  add([0, header.length * 8, 0, ciphertext.length * 8]);
  return y;
}

function counterBlock(iv, count) {
  return iv.concat([count >>> 24, count >>> 16 & 0xff, count >>> 8 & 0xff, count & 0xff]);
}

// 7.2: all arguments are arrays of bytes; the sealed data is the ciphertext and the tag. Returns
// the plaintext, or null if the data is not authentic.
exports.open = function(key, iv, header, sealed) {
  if (key.length !== 32 || iv.length !== 12 || sealed.length < 16) {
    return null;
  }
  var schedule = aes.expandKey(key);
  var ciphertext = sealed.slice(0, sealed.length - 16);
  var tag = toWords(sealed, ciphertext.length);

  var h = toWords(aes.encryptBlock(schedule, ZERO_BLOCK), 0);
  var mask = toWords(aes.encryptBlock(schedule, counterBlock(iv, 1)), 0);
  var difference = 0;
  ghash(multiplesOf(h), header, ciphertext).forEach(function(word, i) {
    difference |= word ^ mask[i] ^ tag[i];
  });
  if (difference !== 0) {
    return null;
  }

  var stream;
  return ciphertext.map(function(value, i) {
    if (i % 16 === 0) {
      stream = aes.encryptBlock(schedule, counterBlock(iv, 2 + i / 16));
    }
    return value ^ stream[i % 16];
  });
};
