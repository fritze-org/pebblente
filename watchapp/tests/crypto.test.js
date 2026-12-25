'use strict';

// The phone's cryptography, compared with Node's crypto module and the examples in the standards.

const test = require('node:test');
const assert = require('node:assert');
const crypto = require('node:crypto');

const aes = require('../src/pkjs/aes256');
const bytes = require('../src/pkjs/bytes');
const gcm = require('../src/pkjs/gcm');

const HEADER = Buffer.from('totp-sync:1');

function seal(key, iv, header, plain) {
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  cipher.setAAD(header);
  return Buffer.concat([cipher.update(plain), cipher.final(), cipher.getAuthTag()]);
}

function flip(buffer, bit) {
  const changed = Buffer.from(buffer);
  changed[bit >> 3] ^= 0x80 >> (bit & 7);
  return changed;
}

function open(key, iv, header, sealed) {
  return gcm.open([...key], [...iv], [...header], [...sealed]);
}

test('AES-256: example C.3 of FIPS 197', () => {
  const key = [...Array(32).keys()];
  const block = [...Buffer.from('00112233445566778899aabbccddeeff', 'hex')];
  assert.equal(bytes.toHex(aes.encryptBlock(aes.expandKey(key), block)),
               '8ea2b7ca516745bfeafc49904b496089');
});

test('AES-256: 500 random keys and blocks', () => {
  for (let i = 0; i < 500; i++) {
    const key = crypto.randomBytes(32);
    const block = crypto.randomBytes(16);
    const expected = crypto.createCipheriv('aes-256-ecb', key, null).update(block);
    assert.deepEqual(aes.encryptBlock(aes.expandKey([...key]), [...block]), [...expected]);
  }
});

test('GCM: payloads of 0 to 300 bytes', () => {
  for (let size = 0; size <= 300; size++) {
    const [key, iv, plain] = [32, 12, size].map((n) => crypto.randomBytes(n));
    const sealed = seal(key, iv, HEADER, plain);
    assert.deepEqual(open(key, iv, HEADER, sealed), [...plain], `size ${size}`);
  }
});

test('GCM: headers of other lengths, and a large payload', () => {
  for (const size of [0, 1, 15, 16, 17, 40]) {
    const [key, iv, header, plain] = [32, 12, size, 50].map((n) => crypto.randomBytes(n));
    assert.deepEqual(open(key, iv, header, seal(key, iv, header, plain)), [...plain]);
  }
  const [key, iv, plain] = [32, 12, 30000].map((n) => crypto.randomBytes(n));
  assert.deepEqual(open(key, iv, HEADER, seal(key, iv, HEADER, plain)), [...plain]);
});

test('GCM: every changed bit is noticed', () => {
  const [key, iv, plain] = [32, 12, 37].map((n) => crypto.randomBytes(n));
  const sealed = seal(key, iv, HEADER, plain);
  assert.notEqual(open(key, iv, HEADER, sealed), null);
  for (let bit = 0; bit < sealed.length * 8; bit++) {  // data and tag
    assert.equal(open(key, iv, HEADER, flip(sealed, bit)), null, `data or tag, bit ${bit}`);
  }
  for (let bit = 0; bit < iv.length * 8; bit++) {
    assert.equal(open(key, flip(iv, bit), HEADER, sealed), null, `IV, bit ${bit}`);
  }
  for (let bit = 0; bit < HEADER.length * 8; bit++) {
    assert.equal(open(key, iv, flip(HEADER, bit), sealed), null, `header, bit ${bit}`);
  }
  for (let bit = 0; bit < key.length * 8; bit++) {
    assert.equal(open(flip(key, bit), iv, HEADER, sealed), null, `key, bit ${bit}`);
  }
  for (let size = 0; size < sealed.length; size++) {
    assert.equal(open(key, iv, HEADER, sealed.subarray(0, size)), null, `cut to ${size}`);
  }
});

test('base64url is strict', () => {
  for (let size = 0; size < 70; size++) {
    const data = crypto.randomBytes(size);
    assert.deepEqual(bytes.fromBase64url(data.toString('base64url')), [...data]);
  }
  for (const text of ['A', 'AAAAA', 'AA==', 'AB', 'AAB', 'A+AA', 'A/AA', 'AA AA', 'AAAA\n', 'é']) {
    assert.equal(bytes.fromBase64url(text), null, text);
  }
});

test('UTF-8 in both directions', () => {
  const text = 'a\u0000\u007fäß€\u{1F511}"\\';
  assert.deepEqual(bytes.fromText(text), [...Buffer.from(text)]);
  assert.equal(bytes.toText([...Buffer.from(text)]), text);
  for (const bad of [[0xff], [0xc3], [0xc0, 0x80], [0xed, 0xa0, 0x80]]) {
    assert.throws(() => bytes.toText(bad));
  }
  assert.throws(() => bytes.fromText('\ud800'));
});
