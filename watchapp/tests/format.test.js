'use strict';

const test = require('node:test');
const assert = require('node:assert');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

const format = require('../src/pkjs/format');

const KEY = crypto.randomBytes(32);
const CODE = {name: 'Example', user: 'alice', key: 'MTIzNDU2Nzg5MDEyMzQ1Njc4OTA', digits: 6, period: 30};

function seal(text) {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', KEY, iv);
  cipher.setAAD(Buffer.from('totp-sync:1'));
  const data = Buffer.concat([cipher.update(text), cipher.final(), cipher.getAuthTag()]);
  return `totp-sync:1:${iv.toString('base64url')}:${data.toString('base64url')}`;
}

const open = (text) => format.openFile(text, [...KEY]);
const openCodes = (codes, ts = 5) => open(seal(JSON.stringify({ts, codes})));

test('the example in docs/format.md', () => {
  const text = fs.readFileSync(path.join(__dirname, '../../docs/format.md'), 'utf8');
  const [link, file, plain] = [...text.matchAll(/```text\n([^]*?)\n```/g)].slice(-3).map((m) => m[1]);
  const parsed = format.parseLink(link);
  assert.ok(parsed);
  const opened = format.openFile(file.replace(/\n/g, ''), parsed.key);
  const expected = JSON.parse(plain);
  assert.equal(opened.error, undefined);
  assert.equal(opened.ts, expected.ts);
  assert.deepEqual(opened.records.map((r) => Buffer.from(r.slice(5 + r[2], 5 + r[2] + r[3])).toString()),
                   expected.codes.map((c) => c.name));
});

test('sync links', () => {
  const key = KEY.toString('base64url');
  assert.deepEqual(format.parseLink(`https://pebble.example.org/abc#${key}`),
                   {url: 'https://pebble.example.org/abc', key: [...KEY]});
  assert.equal(format.parseLink(`https://pebble.example.org:8443/a/b?c=d#${key}`).url,
               'https://pebble.example.org:8443/a/b?c=d');
  for (const bad of [
    '', 'https://pebble.example.org/abc', `http://pebble.example.org/abc#${key}`,
    `pebble.example.org/abc#${key}`, `https://#${key}`, `https:///abc#${key}`,
    `https://pebble.example.org/abc#${key}x`, `https://pebble.example.org/abc#${key.slice(1)}`,
    `https://pebble.example.org/a#b#${key}`, `https://pebble.example.org/a b#${key}`,
    `https://user:secret@pebble.example.org/abc#${key}`, `javascript:1//#${key}`,
    `https://pebble.example.org/abc#${key.slice(0, 42)}+`, `https://pebble.example.org/abc#${'_'.repeat(43)}`,
  ]) {
    assert.equal(format.parseLink(bad), null, bad);
  }
});

test('a valid file', () => {
  const opened = openCodes([CODE, {...CODE, user: '', digits: 8, period: 255}], 1790000000);
  assert.equal(opened.ts, 1790000000);
  assert.equal(opened.revision.length, 8);
  assert.deepEqual(opened.records[0].slice(0, 5), [6, 30, 20, 7, 5]);
  assert.equal(Buffer.from(opened.records[0].slice(5)).toString(), '12345678901234567890Examplealice');
  assert.deepEqual(opened.records[1].slice(0, 5), [8, 255, 20, 7, 0]);
  assert.equal(open(seal(JSON.stringify({ts: 1, codes: []})) + '\n').records.length, 0);
});

test('limits of every field', () => {
  const good = [
    {name: 'x'.repeat(48)}, {name: 'ä'.repeat(24)}, {name: '\u{1F511}'.repeat(12)}, {user: 'y'.repeat(48)},
    {key: Buffer.alloc(64, 1).toString('base64url')}, {key: 'AQ'}, {period: 1}, {period: 255}, {extra: 1},
  ];
  const bad = [
    {name: ''}, {name: 'x'.repeat(49)}, {name: 'ä'.repeat(24) + 'x'}, {name: 5}, {name: null},
    {name: undefined}, {name: '\ud800'}, {user: 'y'.repeat(49)}, {user: undefined}, {user: 0},
    {key: ''}, {key: Buffer.alloc(65, 1).toString('base64url')}, {key: 'AR'}, {key: 'AQ=='}, {key: 1},
    {digits: 7}, {digits: '6'}, {digits: undefined}, {period: 0}, {period: 256}, {period: 1.5},
    {period: '30'}, {period: -30}, {period: null},
  ];
  for (const change of good) {
    assert.equal(openCodes([CODE, {...CODE, ...change}]).error, undefined, JSON.stringify(change));
  }
  for (const change of bad) {
    assert.equal(openCodes([CODE, {...CODE, ...change}]).error, 'content', JSON.stringify(change));
  }
  assert.equal(openCodes(Array(100).fill(CODE)).records.length, 100);
  assert.equal(openCodes(Array(101).fill(CODE)).error, 'content');
});

test('invalid content', () => {
  for (const text of [
    '', 'x', 'null', '1', '[]', '{}', '{"ts":1}', '{"codes":[]}', '{"ts":"1","codes":[]}',
    '{"ts":-1,"codes":[]}', '{"ts":1.5,"codes":[]}', '{"ts":1,"codes":{}}', '{"ts":1,"codes":[null]}',
    '{"ts":1,"codes":["x"]}', '{"ts":1,"codes":[[]]}', '{"ts":1,"codes":"x"}', '{"ts":1e99,"codes":[]}',
    Buffer.from([0xff]),
  ]) {
    assert.equal(open(seal(text)).error, 'content', String(text));
  }
});

test('invalid files', () => {
  const file = seal(JSON.stringify({ts: 1, codes: [CODE]}));
  const [head, version, iv, data] = file.split(':');
  for (const bad of [
    '', '<html></html>', ` ${file}`, `${file} `, `${file}\n\n`, `${file}:`, `${file}=`,
    `pebble-auth-sync:1:${iv}:${data}`, `${head}:2:${iv}:${data}`, `${head}:${version}:${iv}A:${data}`,
    `${head}:${version}:${iv}:`, `${head}:${version}:${iv}:AAAA`,
  ]) {
    assert.equal(open(bad).error, 'format', bad);
  }
  const other = crypto.randomBytes(32);
  assert.equal(format.openFile(file, [...other]).error, 'key');
});

test('the notices shipped with the app are those in NOTICE', () => {
  const notice = fs.readFileSync(path.join(__dirname, '../../NOTICE'), 'utf8');
  assert.ok(notice.includes(`\n${require('../src/pkjs/notices')}\n`));
});
