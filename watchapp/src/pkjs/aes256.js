'use strict';

// The AES-256 cipher (encryption only), written from the text of FIPS 197. Section numbers refer
// to that document. The state is an array of 16 bytes, column after column.

var ROUNDS = 14;

// 4.2: multiplication by x
function xtimes(b) {
  return (b << 1 ^ (b & 0x80 ? 0x1b : 0)) & 0xff;
}

function multiply(b, c) {
  var product = 0;
  for (; c > 0; c >>= 1) {
    if (c & 1) {
      product ^= b;
    }
    b = xtimes(b);
  }
  return product;
}

// 4.4 and 5.1.1: the inverse is b^254, which is also right for 0, followed by the affine
// transformation. Bit i of the result has the bits i, i+4, i+5, i+6 and i+7 of the inverse.
function substitute(b) {
  var inverse = 1;
  for (var bit = 7; bit >= 0; bit--) {
    inverse = multiply(inverse, inverse);
    if (254 >> bit & 1) {
      inverse = multiply(inverse, b);
    }
  }
  var twice = inverse << 8 | inverse;
  return (inverse ^ twice >> 4 ^ twice >> 5 ^ twice >> 6 ^ twice >> 7 ^ 0x63) & 0xff;
}

var SBOX = [];
var SBOX_DOUBLED = [];
for (var value = 0; value < 256; value++) {
  SBOX.push(substitute(value));
  SBOX_DOUBLED.push(xtimes(SBOX[value]));
}

// 5.2: returns the key schedule as one array of bytes, 16 for each round key.
exports.expandKey = function(key) {
  var schedule = key.slice();
  var constant = 1;
  while (schedule.length < 16 * (ROUNDS + 1)) {
    var at = schedule.length;
    var word = schedule.slice(at - 4);
    if (at % 32 === 0) {
      word = [SBOX[word[1]] ^ constant, SBOX[word[2]], SBOX[word[3]], SBOX[word[0]]];
      constant = xtimes(constant);
    } else if (at % 32 === 16) {
      word = word.map(function(b) { return SBOX[b]; });
    }
    for (var i = 0; i < 4; i++) {
      schedule.push(schedule[at - 32 + i] ^ word[i]);
    }
  }
  return schedule;
};

// 5.1: encrypts one block of 16 bytes.
exports.encryptBlock = function(schedule, block) {
  var state = [];
  var i;
  for (i = 0; i < 16; i++) {
    state.push(block[i] ^ schedule[i]);
  }
  for (var round = 1; round <= ROUNDS; round++) {
    var next = [];
    for (i = 0; i < 16; i++) {
      // Byte i is in row i % 4. After ShiftRows, row r of this column holds what was r columns
      // further on, which is at i + 4r. Going one row down in the shifted column adds 5.
      var column = i - i % 4;
      var row = i % 4;
      var own = state[(i + 4 * row) % 16];
      if (round === ROUNDS) {
        next.push(SBOX[own] ^ schedule[16 * round + i]);
        continue;
      }
      var below = state[(column + (row + 1) % 4 * 5) % 16];
      var third = state[(column + (row + 2) % 4 * 5) % 16];
      var fourth = state[(column + (row + 3) % 4 * 5) % 16];
      // MixColumns: 2 * own + 3 * below + third + fourth
      next.push(SBOX_DOUBLED[own] ^ SBOX_DOUBLED[below] ^ SBOX[below] ^ SBOX[third] ^
                SBOX[fourth] ^ schedule[16 * round + i]);
    }
    state = next;
  }
  return state;
};
