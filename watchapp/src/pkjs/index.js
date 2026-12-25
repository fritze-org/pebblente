'use strict';

var settings = require('./settings');
var sync = require('./sync');
var watch = require('./watch');

Pebble.addEventListener('ready', function() {
  sync.run(false);
});

Pebble.addEventListener('appmessage', function(event) {
  watch.received(event.payload);
});

Pebble.addEventListener('showConfiguration', function() {
  Pebble.openURL(settings.pageUrl());
});

Pebble.addEventListener('webviewclosed', function(event) {
  // There is no response if the page was closed without saving.
  if (event && event.response && settings.save(event.response)) {
    sync.run(true);
  }
});
