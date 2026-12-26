'use strict';

// End to end: fake Ente CLI -> real publish.py -> real phone code -> real C code of the watch.

const {afterEach, beforeEach, test} = require('node:test');
const assert = require('node:assert');
const childProcess = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const {Phone, Watch} = require('./phone');

const SERVER = path.join(__dirname, '../../server');
// How to start publish.py. The default needs uv; the package "cryptography" is its only dependency.
const PYTHON = (process.env.PUBLISH || 'uv run --quiet --script').split(' ');

const RFC_SECRET = 'GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ';
const entry = (name, user, extra = '', secret = RFC_SECRET) =>
  `otpauth://totp/${encodeURIComponent(name)}:${encodeURIComponent(user)}?secret=${secret}` +
  `&issuer=${encodeURIComponent(name)}${extra}&codeDisplay=` +
  encodeURIComponent('{"tags":["Watch"],"trashed":false}');

const ALICE = entry('Example', 'alice', '&digits=8');
const BOB = entry('Bank', 'bob', '', 'JBSWY3DPEHPK3PXP');
const ALICE_SHOWN = 'Example|alice|94287082';  // RFC 6238 at the time 59
const BOB_SHOWN = /^Bank\|bob\|\d{6}$/;

let dir, phone, watch, link, answer;

function publish(lines, ...args) {
  fs.writeFileSync(path.join(dir, 'export'), lines.join('\n'));
  return runServer('run', ...args);
}

function runServer(...args) {
  return childProcess.execFileSync(PYTHON[0], [...PYTHON.slice(1), path.join(SERVER, 'publish.py'), ...args], {
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
    env: {
      ...process.env,
      PEBBLE_SYNC_CONFIG: path.join(dir, 'config.json'),
      PEBBLE_SYNC_WWW: path.join(dir, 'www'),
      ENTE_BIN: path.join(SERVER, 'tests/fake_ente.sh'),
      FAKE_EXPORT: path.join(dir, 'export'),
    },
  }).trim();
}

const file = () => path.join(dir, 'www', new URL(link).pathname.slice(1));

function serve(url) {
  assert.ok(!url.includes('#'), 'the key was part of a request');
  const name = path.join(dir, 'www', path.basename(new URL(url).pathname));
  return fs.existsSync(name) ? {status: 200, text: fs.readFileSync(name, 'utf8')} : {status: 404, text: ''};
}

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'totp-sync-'));
  link = runServer('init', '--url', 'https://pebble.example.org', '--allow-pipe');
  answer = serve;
  watch = new Watch();
  phone = new Phone(watch, (url) => answer(url));
});

afterEach(() => {
  try {
    // Whatever happened: no log and no notification may contain the link, a secret or a code.
    const key = link.split('#')[1];
    const visible = [...phone.logs, ...phone.notifications].join('\n');
    for (const secret of [link, key, new URL(link).pathname, RFC_SECRET, 'pebble.example.org',
                          'MTIzNDU2Nzg5MDEyMzQ1Njc4OTA', '94287082', 'JBSWY3DPEHPK3PXP', 'alice']) {
      assert.ok(!visible.includes(secret), `visible: ${secret}`);
    }
    // Nor may the phone keep the decrypted list, or the watch receive the link.
    assert.ok(![...phone.storage.values()].join().includes('MTIzNDU2Nzg5'));
    for (const message of phone.sent) {
      assert.ok(!Buffer.from(message).includes(key));
    }
  } finally {
    watch.close();
    fs.rmSync(dir, {recursive: true});
  }
});

async function firstSync(lines = [ALICE, BOB]) {
  publish(lines);
  await phone.open();
  phone.save({link});
  await phone.settle();
  assert.deepEqual(phone.notifications, []);
}

const transfers = () => phone.sent.filter((message) => message[0] === 4).length;

test('after a rotation only the new link works', async () => {
  await firstSync([ALICE]);
  const old = link;
  link = runServer('rotate', '--allow-pipe');
  assert.notEqual(link, old);
  publish([ALICE, BOB]);
  phone.save({link: old});
  await phone.settle();
  assert.equal(phone.notifications.length, 1);
  assert.match(phone.notifications[0], /no file at this address/);
  assert.equal((await watch.show()).codes.length, 1);
  phone.save({link});
  await phone.settle();
  assert.equal(phone.notifications.length, 1);
  assert.equal((await watch.show()).codes.length, 2);
});

test('nothing is set up', async () => {
  await phone.open();
  const shown = await watch.show();
  assert.equal(shown.state, 'empty');
  assert.deepEqual([phone.requests, phone.notifications, transfers()], [[], [], 0]);
});

test('first sync, no change, add, remove, empty list', async () => {
  await firstSync();
  let shown = await watch.show();
  assert.equal(shown.state, 'valid');
  assert.match(shown.codes[0], BOB_SHOWN);
  assert.equal(shown.codes[1], ALICE_SHOWN);
  assert.deepEqual(phone.requests, [link.split('#')[0]]);

  assert.equal(publish([ALICE, BOB]), 'unchanged, 2 codes');
  await phone.open();
  assert.equal(transfers(), 1);
  assert.deepEqual((await watch.show()).codes, shown.codes);

  publish([ALICE, BOB, entry('Cloud', '')]);
  await phone.open();
  shown = await watch.show();
  assert.deepEqual(shown.codes.map((c) => c.split('|')[0]), ['Bank', 'Cloud', 'Example']);

  publish([ALICE]);
  await phone.open();
  assert.deepEqual((await watch.show()).codes, [ALICE_SHOWN]);

  publish([], '--allow-empty');
  await phone.open();
  shown = await watch.show();
  assert.deepEqual([shown.state, shown.codes], ['valid', []]);
  assert.deepEqual(phone.notifications, []);
});

test('preferences', async () => {
  await firstSync();
  phone.save({link, timeout: '120', wrap: true});
  await phone.settle();
  let shown = await watch.show();
  assert.deepEqual([shown.timeout, shown.wrap], [120, true]);
  await phone.open();
  shown = await watch.show();
  assert.deepEqual([shown.timeout, shown.wrap, shown.codes.length], [120, true, 2]);
  phone.save({link, timeout: '77', wrap: false});
  await phone.settle();
  shown = await watch.show();
  assert.deepEqual([shown.timeout, shown.wrap], [0, false]);
});

test('the settings page works with the stored values and can be cancelled', async () => {
  await firstSync();
  phone.emit('showConfiguration', {});
  const page = decodeURIComponent(phone.pages[0]);
  assert.ok(page.startsWith('data:text/html'));
  assert.ok(!page.includes(link));
  for (const notice of ['not affiliated', 'Pebble Technology', 'WITHOUT WARRANTY OF ANY KIND']) {
    assert.ok(page.includes(notice), notice);
  }
  const before = transfers();
  for (const response of ['', 'CANCELLED', '%', '{}', '{"timeout":{"value":"30"}}',
                          '{"link":{"value":null}}', '{"link":{}}', '{"link":{"value":7}}']) {
    phone.emit('webviewclosed', {response});
    await phone.settle();
  }
  phone.emit('webviewclosed', undefined);
  await phone.settle();
  assert.equal(transfers(), before);
  await phone.open();
  assert.equal((await watch.show()).codes.length, 2);
});

test('an older file is rejected', async () => {
  await firstSync([ALICE]);
  const old = fs.readFileSync(file(), 'utf8');
  publish([ALICE, BOB]);
  await phone.open();
  assert.equal((await watch.show()).codes.length, 2);

  fs.writeFileSync(file(), old);
  await phone.open();
  assert.equal((await watch.show()).codes.length, 2);
  assert.deepEqual(phone.notifications, []);
  phone.save({link});
  await phone.settle();
  assert.equal((await watch.show()).codes.length, 2);
  assert.match(phone.notifications[0], /older list/);
});

test('an older file is also rejected after using another link', async () => {
  await firstSync([ALICE]);
  const old = fs.readFileSync(file(), 'utf8');
  publish([ALICE, BOB]);
  await phone.open();

  const other = 'https://pebble.example.org/other#' + link.split('#')[1];
  answer = (url) => url.endsWith('/other') ? {status: 200, text: old} : serve(url);
  phone.save({link: other});
  await phone.settle();
  assert.deepEqual((await watch.show()).codes, [ALICE_SHOWN]);

  fs.writeFileSync(file(), old);
  phone.notifications = [];
  phone.save({link});
  await phone.settle();
  assert.match(phone.notifications[0], /older list/);
  assert.equal((await watch.show()).codes.length, 2);  // the last accepted list of this link
});

test('links with the same address but other keys are different links', async () => {
  await firstSync([ALICE]);
  const old = fs.readFileSync(file(), 'utf8');
  publish([ALICE, BOB]);
  await phone.open();

  // Another publisher with its own key uses the same address.
  const config = path.join(dir, 'config.json');
  const mine = fs.readFileSync(config, 'utf8');
  const key = link.split('#')[1];
  const otherKey = 'B'.repeat(42) + 'A';
  fs.writeFileSync(config, mine.replace(key, otherKey));
  publish([ALICE]);
  phone.save({link: link.replace(key, otherKey)});
  await phone.settle();
  assert.deepEqual((await watch.show()).codes, [ALICE_SHOWN]);

  fs.writeFileSync(config, mine);
  fs.writeFileSync(file(), old);
  phone.notifications = [];
  phone.save({link});
  await phone.settle();
  assert.match(phone.notifications[0], /older list/);
  assert.equal((await watch.show()).codes.length, 2);
});

test('two addresses with the same file are different links', async () => {
  await firstSync([ALICE]);
  const old = fs.readFileSync(file(), 'utf8');
  publish([ALICE, BOB]);
  await phone.open();
  const newer = fs.readFileSync(file(), 'utf8');
  answer = (url) => url.endsWith('/other') ? {status: 200, text: newer} : serve(url);
  phone.save({link: 'https://pebble.example.org/other#' + link.split('#')[1]});
  await phone.settle();
  await phone.open();

  fs.writeFileSync(file(), old);
  phone.notifications = [];
  phone.save({link});
  await phone.settle();
  assert.match(phone.notifications[0] || '', /older list/);
  assert.equal((await watch.show()).codes.length, 2);
});

test('a list that the phone cannot keep is not used', async () => {
  await firstSync([ALICE]);
  const set = phone.storage.set;
  phone.storage.set = function(key, value) {
    if (key === 'totp-sync-files') {
      throw new Error('full');
    }
    return set.call(this, key, value);
  };
  publish([ALICE, BOB]);
  phone.save({link});
  await phone.settle();
  assert.match(phone.notifications[0], /storage/);
  assert.deepEqual((await watch.show()).codes, [ALICE_SHOWN]);
  delete phone.storage.set;
  await phone.open();
  assert.equal((await watch.show()).codes.length, 2);
});

test('failures change nothing and are only shown after saving', async () => {
  await firstSync();
  const before = await watch.show();
  const good = fs.readFileSync(file(), 'utf8');
  const changed = (at) => good.slice(0, at) + (good[at] === 'A' ? 'B' : 'A') + good.slice(at + 1);
  const cases = [
    [{status: 200, text: changed(14)}, /key/],
    [{status: 200, text: changed(40)}, /key/],
    [{status: 200, text: changed(good.length - 10)}, /key/],
    [{status: 200, text: good.replace(':1:', ':2:')}, /not a TOTP Sync file/],
    [{status: 200, text: '<html>Sign in</html>'}, /not a TOTP Sync file/],
    [{status: 200, text: ''}, /not a TOTP Sync file/],
    [{status: 200, text: 'x'.repeat(300000)}, /not a TOTP Sync file/],
    [{status: 404, text: ''}, /no file/],
    [{status: 403, text: ''}, /refused/],
    [{status: 500, text: good}, /refused/],
    [{status: 304, text: ''}, /refused/],
    [{error: true}, /did not answer/],
    [{delay: Infinity}, /too long/],
    [{delay: 16000, status: 200, text: good}, /too long/],
  ];
  for (const [response, advice] of cases) {
    answer = () => response;
    phone.notifications = [];
    await phone.open();
    assert.deepEqual(phone.notifications, [], String(advice));
    phone.save({link});
    await phone.settle();
    assert.equal(phone.notifications.length, 1, String(advice));
    assert.match(phone.notifications[0], advice);
    assert.deepEqual(await watch.show(), before);
  }
  assert.equal(transfers(), 1);
});

test('a slow answer within the time limit is used', async () => {
  answer = (url) => ({...serve(url), delay: 14000});
  await firstSync();
  assert.equal((await watch.show()).codes.length, 2);
});

test('an invalid link is an error and does not clear the watch', async () => {
  await firstSync();
  for (const bad of [link.replace('https', 'http'), link.slice(0, -1), link.split('#')[0], 'nonsense']) {
    phone.notifications = [];
    const requests = phone.requests.length;
    phone.save({link: bad});
    await phone.settle();
    assert.equal(phone.requests.length, requests);
    assert.match(phone.notifications[0], /link is not valid/);
    assert.equal((await watch.show()).codes.length, 2);
    await phone.open();
    assert.equal((await watch.show()).codes.length, 2);
  }
  // Pasted with spaces around it, it is fine.
  phone.save({link: ` ${link}\n`});
  phone.notifications = [];
  await phone.settle();
  assert.deepEqual(phone.notifications, []);
});

test('the link changes while a request is running', async () => {
  await firstSync([ALICE]);
  phone.abortWorks = false;  // the old answer arrives all the same
  publish([ALICE, BOB]);
  const otherLink = 'https://pebble.example.org/other#' + link.split('#')[1];
  const newFile = fs.readFileSync(file(), 'utf8');
  answer = (url) => url.endsWith('/other') ? {delay: 100, status: 404} : {delay: 5000, status: 200, text: newFile};
  phone.start();
  await phone.settle(() => phone.requests.length === 2);
  phone.save({link: otherLink});
  await phone.settle();
  // The late answer for the old link was discarded: neither shown nor kept.
  assert.deepEqual((await watch.show()).codes, [ALICE_SHOWN]);
  assert.ok(!phone.storage.get('totp-sync-files').includes(newFile.trim()));
});

const lastPage = () => {
  phone.emit('showConfiguration');
  return decodeURIComponent(phone.pages.at(-1));
};

test('the settings page never contains the saved link', async () => {
  await phone.open();
  assert.ok(!lastPage().includes('A link is saved'));
  assert.ok(!lastPage().includes("messageKey:\"remove\""));
  await firstSync();
  phone.save({link: '', timeout: '60'});
  await phone.settle();
  const secrets = [...link.split('#'), new URL(link).pathname, 'pebble.example.org'];
  let page = lastPage();
  assert.ok(page.includes('A link is saved') && page.includes("messageKey:\"remove\""));
  assert.ok(secrets.every((secret) => !page.includes(secret)));

  phone.save({link: `${link}x`});
  await phone.settle();
  phone.notifications = [];
  page = lastPage();
  assert.ok(page.includes('The saved link is not valid'));
  assert.ok(secrets.every((secret) => !page.includes(secret)));
});

test('an empty field keeps the saved link and the codes', async () => {
  await firstSync([ALICE]);
  publish([ALICE, BOB]);
  phone.save({link: ' ', timeout: '120'});
  await phone.settle();
  const shown = await watch.show();
  assert.deepEqual([shown.codes.length, shown.timeout], [2, 120]);
  assert.deepEqual(phone.notifications, []);
  assert.equal(phone.storage.get('totp-sync-link'), link);
  assert.ok(!phone.storage.get('clay-settings').includes('https'));
});

test('removing wins over a pasted link and happens only once', async () => {
  await firstSync();
  phone.save({link, remove: true});
  await phone.settle();
  assert.deepEqual((await watch.show()).codes, []);
  assert.ok(![...phone.storage.values()].join().includes('https'));
  assert.ok(!phone.storage.get('clay-settings').includes('remove'));
});

test('the link of version 1.0.0 is taken over', async () => {
  publish([ALICE]);
  phone.storage.set('clay-settings', JSON.stringify({link: ` ${link} `, timeout: '60', wrap: true}));
  await phone.open();
  assert.deepEqual((await watch.show()).codes, [ALICE_SHOWN]);
  assert.equal(phone.storage.get('totp-sync-link'), link);
  assert.deepEqual(JSON.parse(phone.storage.get('clay-settings')), {timeout: '60', wrap: true});
  assert.ok(!lastPage().includes('pebble.example.org'));
});

test('a choice made with version 1.0.0 after going back to it wins', async () => {
  await firstSync();
  // It cleared its own link, but does not know the new key.
  phone.storage.set('clay-settings', JSON.stringify({link: ''}));
  phone.storage.set('totp-sync-clear', '1');
  phone.storage.delete('totp-sync-files');
  await phone.open();
  assert.deepEqual((await watch.show()).codes, []);
  assert.ok(!phone.storage.has('totp-sync-link'));

  phone.storage.set('totp-sync-link', 'https://pebble.example.org/old#' + link.split('#')[1]);
  phone.storage.set('clay-settings', JSON.stringify({link}));
  await phone.open();
  assert.equal(phone.storage.get('totp-sync-link'), link);
  assert.equal((await watch.show()).codes.length, 2);
});

test('there is no settings page while the old link cannot be moved', async () => {
  publish([ALICE]);
  for (const full of ['totp-sync-link', 'clay-settings']) {
    phone.storage.clear();
    phone.storage.set('clay-settings', JSON.stringify({link}));
    const set = phone.storage.set;
    phone.storage.set = function(key, value) {
      if (key === full) {
        throw new Error('full');
      }
      return set.call(this, key, value);
    };
    phone.notifications = [];
    await phone.open();
    assert.deepEqual((await watch.show()).codes, [ALICE_SHOWN]);  // it still works
    const pages = phone.pages.length;
    phone.emit('showConfiguration');
    assert.equal(phone.pages.length, pages);
    assert.match(phone.notifications[0], /Free some storage/);

    delete phone.storage.set;
    assert.ok(!lastPage().includes('pebble.example.org'));
    assert.equal(phone.pages.length, pages + 1);
    assert.equal(phone.storage.get('totp-sync-link'), link);
  }
});

test('an answer that is not from the page changes nothing', async () => {
  await firstSync();
  const before = [...phone.storage].sort();
  for (const response of ['nonsense', '{}', '{"remove":{"value":true}}', '{"link":{"value":1}}']) {
    phone.emit('webviewclosed', {response: encodeURIComponent(response)});
    await phone.settle();
    assert.deepEqual([...phone.storage].sort(), before, response);
  }
  assert.equal((await watch.show()).codes.length, 2);
});

test('clearing the link removes the codes', async () => {
  await firstSync();
  phone.save({remove: true});
  await phone.settle();
  let shown = await watch.show();
  assert.deepEqual([shown.state, shown.codes], ['valid', []]);
  assert.deepEqual([...phone.storage.keys()].sort(), ['clay-settings', 'totp-sync-clear']);
  assert.ok(!phone.storage.get('clay-settings').includes('https'));
  const before = transfers();
  await phone.open();
  assert.equal(transfers(), before);

  phone.save({link});
  await phone.settle();
  assert.equal((await watch.show()).codes.length, 2);
});

test('saving without a link clears the watch even if the phone knows no link', async () => {
  await firstSync();
  phone.storage.clear();  // a new phone, or one that lost its settings
  await phone.open();
  assert.equal((await watch.show()).codes.length, 2);  // only saving is a deliberate act
  phone.save({link: ''});
  await phone.settle();
  assert.deepEqual((await watch.show()).codes, []);
});

test('the link is cleared while a request is running', async () => {
  publish([ALICE]);
  answer = (url) => ({...serve(url), delay: 5000});
  phone.abortWorks = false;
  await phone.open();
  phone.save({link});
  await phone.settle(() => phone.requests.length === 1);
  phone.save({remove: true});
  await phone.settle();
  assert.deepEqual((await watch.show()).codes, []);
  assert.ok(!phone.storage.has('totp-sync-files'));
});

test('clearing the link while the watch is away is made up for later', async () => {
  await firstSync();
  phone.lose = () => 'message';
  phone.save({remove: true});
  await phone.settle();
  assert.equal((await watch.show()).codes.length, 2);
  phone.lose = () => null;
  await phone.open();
  assert.deepEqual((await watch.show()).codes, []);
});

test('a wipe that did not reach the watch is not lost if the next link fails', async () => {
  const key = link.split('#')[1];
  const tooMany = [...Array(100).keys()].map((i) => entry(`Service number ${i}`, 'someone@pebble.example.org'));
  for (const problem of ['invalid', 'missing', 'refused']) {
    phone.notifications = [];
    await firstSync();
    phone.lose = () => 'message';
    phone.save({remove: true});
    await phone.settle();
    assert.equal((await watch.show()).codes.length, 2);

    phone.lose = () => null;
    if (problem === 'refused') {
      publish(tooMany);
    }
    phone.notifications = [];
    phone.save({link: {invalid: 'nonsense', refused: link,
                       missing: 'https://pebble.example.org/none#' + key}[problem]});
    await phone.settle();
    assert.deepEqual((await watch.show()).codes, [], problem);
    assert.equal(phone.notifications.length, 1, problem);

    publish([ALICE]);
    phone.save({link});
    await phone.settle();
    assert.equal((await watch.show()).codes.length, 1);
    assert.ok(!phone.storage.has('totp-sync-clear'));
  }
});

test('lost messages and acknowledgements', async () => {
  publish([ALICE, BOB]);
  phone.storage.set('clay-settings', JSON.stringify({link}));
  // Each message in turn is lost once, in each possible way.
  for (const how of ['message', 'ack', 'silent']) {
    for (let number = 1; number <= 6; number++) {
      await watch.command('reinstall');
      const first = phone.sent.length;
      phone.lose = (message, count) => count === first + number ? how : null;
      await phone.open();
      const shown = await watch.show();
      assert.deepEqual([shown.state, shown.codes.length], ['valid', 2], `${how} ${number}`);
      assert.equal(phone.sent.length, first + 7, `${how} ${number}`);
    }
  }
});

test('a connection that breaks for good is repaired at the next start', async () => {
  await firstSync([ALICE]);
  publish([ALICE, BOB]);
  for (let number = 1; number <= 6; number++) {
    const first = phone.sent.length;
    phone.lose = (message, count) => count >= first + number ? 'message' : null;
    await phone.open();
    assert.deepEqual((await watch.show()).codes, [ALICE_SHOWN], `from message ${number}`);
    assert.ok(phone.sent.length <= first + 12);
  }
  phone.lose = () => null;
  await phone.open();
  assert.equal((await watch.show()).codes.length, 2);
  assert.deepEqual(phone.notifications, []);
});

test('lost answers of the watch', async () => {
  publish([ALICE]);
  phone.storage.set('clay-settings', JSON.stringify({link}));
  let answers = 0;
  phone.loseReply = () => ++answers <= 2;  // STATE twice
  await phone.open();
  assert.deepEqual((await watch.show()).codes, [ALICE_SHOWN]);

  publish([ALICE, BOB]);
  phone.loseReply = (reply) => reply[0] === 7;  // RESULT always
  await phone.open();
  assert.equal((await watch.show()).codes.length, 2);
  phone.save({link});
  await phone.settle();
  assert.deepEqual(phone.notifications, []);  // the revision shows that all is well
});

test('lost preferences are reported', async () => {
  await firstSync();
  phone.lose = (message) => message[0] === 3 ? 'message' : null;
  phone.save({link, timeout: '120'});
  await phone.settle();
  assert.match(phone.notifications[0], /did not answer/);
  phone.lose = () => null;
  await phone.open();
  assert.equal((await watch.show()).timeout, 120);
});

test('an old question to the watch does not disturb a new one', async () => {
  publish([ALICE]);
  phone.loseReply = (reply) => reply[0] === 2;
  await phone.open();
  phone.start();
  const first = phone.sent.length;
  await phone.settle(() => phone.sent.length === first + 3 && phone.inFlight === 0);
  phone.save({link});  // the last timer of the first question is still running
  await phone.settle(() => phone.sent.length === first + 6);
  phone.loseReply = () => false;
  await phone.settle();
  assert.deepEqual((await watch.show()).codes, [ALICE_SHOWN]);
});

test('the app on the watch is closed in the middle of a transfer', async () => {
  await firstSync([ALICE]);
  publish([ALICE, BOB]);
  await watch.command('restart');
  phone.start();
  await phone.settle(() => phone.sent.at(-1)[0] === 5);
  await phone.open();
  assert.equal((await watch.show()).codes.length, 2);
});

test('reinstalled watchapp, with and without the server', async () => {
  await firstSync();
  await watch.command('reinstall');
  await phone.open();
  assert.equal((await watch.show()).codes.length, 2);

  await watch.command('reinstall');
  answer = () => ({error: true});
  await phone.open();
  assert.equal((await watch.show()).codes.length, 2);
});

test('writing on the watch is interrupted', async () => {
  await firstSync([ALICE]);
  publish([ALICE, BOB]);
  await watch.command('failwrites 1');
  await phone.open();
  let shown = await watch.show();
  assert.deepEqual([shown.state, shown.codes], ['invalid', []]);
  await watch.command('failwrites -1');
  await phone.open();
  shown = await watch.show();
  assert.deepEqual([shown.state, shown.codes.length], ['valid', 2]);
});

test('100 codes fit on a watch with much storage; else the old list stays', async () => {
  await firstSync([ALICE]);
  const many = [...Array(100).keys()].map((i) => entry(`Service number ${i}`, 'someone@pebble.example.org'));
  publish(many);
  await phone.open();
  assert.deepEqual((await watch.show()).codes, [ALICE_SHOWN]);
  assert.deepEqual(phone.notifications, []);
  phone.save({link});
  await phone.settle();
  assert.match(phone.notifications[0], /too large/);
  assert.deepEqual((await watch.show()).codes, [ALICE_SHOWN]);

  await watch.command('storage 1048576');
  await phone.open();
  assert.equal((await watch.show()).codes.length, 100);
});

test('names with other scripts', async () => {
  await firstSync([entry('Zürich & Söhne', '"quoted" \u{1F511}')]);
  assert.match((await watch.show()).codes[0], /^Zürich & Söhne\|"quoted" \u{1F511}\|/u);
});
