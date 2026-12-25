'use strict';

// The surroundings of the phone code in the end-to-end tests: the Pebble APIs, a clock that runs
// as fast as possible, the network, and a watch that runs the real C code (host/watch_sim.c).

const assert = require('node:assert');
const childProcess = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const readline = require('node:readline');
const vm = require('node:vm');

const PKJS = path.join(__dirname, '../src/pkjs');
// With BUNDLE set, the tests run the JavaScript of the finished app instead of the source files.
const BUNDLE = process.env.BUNDLE;

class Watch {
  constructor() {
    this.process = childProcess.spawn(path.join(__dirname, 'out/watch_sim'));
    this.answers = [];
    let lines = [];
    readline.createInterface({input: this.process.stdout}).on('line', (line) => {
      if (line === '.') {
        this.answers.shift()(lines);
        lines = [];
      } else {
        lines.push(line);
      }
    });
    this.process.on('exit', (code) => {
      assert.ok(this.closed && code === 0, `the watch crashed with status ${code}`);
    });
    this.process.stderr.pipe(process.stderr);
  }

  command(line) {
    return new Promise((resolve) => {
      this.answers.push(resolve);
      this.process.stdin.write(`${line}\n`);
    });
  }

  // {state, timeout, wrap, codes: ['name|user|code', ...]}
  async show(time = 59) {
    const [head, ...codes] = await this.command(`show ${time}`);
    const [, state, timeout, wrap] = /^(\w+) timeout=(\d+) wrap=(\d)$/.exec(head);
    return {state, timeout: Number(timeout), wrap: wrap === '1', codes};
  }

  close() {
    this.closed = true;
    this.process.stdin.end();
  }
}

class Phone {
  // respond(url) returns {status, text, delay, error} or throws an error; delay is in milliseconds.
  constructor(watch, respond) {
    this.watch = watch;
    this.respond = respond;
    this.storage = new Map();
    this.requests = [];
    this.notifications = [];
    this.logs = [];
    this.pages = [];
    this.sent = [];     // all messages to the watch
    this.lose = () => null;  // (message, number) => null, 'message', 'ack' or 'silent'
    this.loseReply = () => false;
    this.now = 0;
    this.running = false;
    this.abortWorks = true;
  }

  // Starts the app: a new JavaScript context, as on a real phone.
  start() {
    const phone = this;
    const listeners = {};
    const timers = this.timers = new Map();
    let lastTimer = 0;
    this.inFlight = 0;
    this.running = true;
    this.context = {};

    class XMLHttpRequest {
      open(method, url) {
        assert.equal(method, 'GET');
        this.url = url;
      }
      send() {
        phone.requests.push(this.url);
        const answer = phone.respond(this.url);
        if (answer.delay === Infinity) {
          return;
        }
        context.setTimeout(() => {
          if (this.aborted) {
            return;
          }
          this.status = answer.status || 0;
          this.responseText = answer.text;
          if (answer.error) {
            this.onerror();
          } else {
            this.onload();
          }
        }, answer.delay || 50);
      }
      abort() {
        this.aborted = phone.abortWorks;
      }
    }

    const context = {
      XMLHttpRequest,
      console: {
        log: (text) => phone.logs.push(String(text)),
        error: (text) => phone.logs.push(String(text)),
      },
      localStorage: {
        getItem: (key) => phone.storage.has(key) ? phone.storage.get(key) : null,
        setItem: (key, value) => { phone.storage.set(key, String(value)); },
        removeItem: (key) => { phone.storage.delete(key); },
      },
      setTimeout: (callback, delay) => {
        timers.set(++lastTimer, {at: phone.now + (delay || 0), callback});
        return lastTimer;
      },
      clearTimeout: (id) => { timers.delete(id); },
      Pebble: {
        platform: 'test',
        addEventListener: (name, callback) => {
          (listeners[name] = listeners[name] || []).push(callback);
        },
        getActiveWatchInfo: () => null,
        getAccountToken: () => '',
        getWatchToken: () => '',
        openURL: (url) => phone.pages.push(url),
        showSimpleNotificationOnPebble: (title, text) => phone.notifications.push(text),
        sendAppMessage: (payload, success, failure) => phone.deliver(context, payload, success, failure),
      },
    };
    context.window = context;
    this.timerContext = context;
    this.emit = (name, event) => (listeners[name] || []).forEach((callback) => callback(event));
    vm.createContext(context);
    if (BUNDLE) {
      vm.runInContext(fs.readFileSync(BUNDLE, 'utf8'), context);
    } else {
      this.load(context, path.join(PKJS, 'index.js'), {});
    }
    this.emit('ready', {});
  }

  load(context, file, loaded) {
    if (!loaded[file]) {
      const module = loaded[file] = {exports: {}};
      const run = vm.runInContext(`(function(module, exports, require) {${fs.readFileSync(file, 'utf8')}\n})`,
                                  context, {filename: file});
      run(module, module.exports, (name) => {
        if (name === 'message_keys') {
          return {MESSAGE: 10000};
        }
        const target = name === '@rebble/clay' ? clayFile() : path.join(path.dirname(file), `${name}.js`);
        return this.load(context, target, loaded);
      });
    }
    return loaded[file].exports;
  }

  deliver(context, payload, success, failure) {
    // Only the packed message may ever reach the watch.
    assert.deepEqual(Object.keys(payload), ['MESSAGE']);
    const message = [...payload.MESSAGE];
    assert.ok(message.every((b) => Number.isInteger(b) && b >= 0 && b <= 255));
    this.sent.push(message);
    const loss = this.lose(message, this.sent.length);
    this.inFlight++;
    const arrived = loss === 'message' || loss === 'silent' || !this.running ? Promise.resolve([]) :
      this.watch.command(`message ${Buffer.from(message).toString('hex')}`);
    arrived.then((lines) => {
      if (this.timerContext !== context) {
        return;  // the app was closed in the meantime
      }
      this.inFlight--;
      for (const line of lines) {
        assert.match(line, /^reply [0-9a-f]{20}$/);
        const reply = [...Buffer.from(line.slice(6), 'hex')];
        if (!this.loseReply(reply)) {
          this.emit('appmessage', {payload: {MESSAGE: reply}});
        }
      }
      if (loss !== 'silent') {
        (loss ? failure : success)({});
      }
    });
  }

  // Runs until nothing is left to do.
  async settle(until = () => false) {
    while (!until()) {
      if (this.inFlight > 0) {
        await new Promise((resolve) => setImmediate(resolve));
        continue;
      }
      const next = [...this.timers].sort((a, b) => a[1].at - b[1].at || a[0] - b[0])[0];
      if (!next) {
        return;
      }
      this.timers.delete(next[0]);
      this.now = Math.max(this.now, next[1].at);
      next[1].callback();
    }
  }

  // Opens the app on the watch and waits for the end of the sync.
  async open() {
    await this.watch.command('restart');
    this.start();
    await this.settle();
  }

  // Saves the settings page.
  save(values) {
    const all = {link: '', timeout: '0', wrap: false, ...values};
    const answer = {};
    for (const key of Object.keys(all)) {
      answer[key] = {value: all[key]};
    }
    this.emit('webviewclosed', {response: encodeURIComponent(JSON.stringify(answer))});
  }
}

function clayFile() {
  const root = path.join(__dirname, '../node_modules/@rebble/clay');
  const file = path.join(root, 'dist/js/index.js');
  if (!fs.existsSync(file)) {  // the Pebble SDK does the same during a build
    childProcess.execFileSync('python3', ['-m', 'zipfile', '-e', path.join(root, 'dist.zip'),
                                          path.join(root, 'dist')]);
  }
  return file;
}

module.exports = {Phone, Watch};
