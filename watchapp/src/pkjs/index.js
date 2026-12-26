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
  var url = settings.pageUrl();
  if (url) {
    Pebble.openURL(url);
  } else {
    Pebble.showSimpleNotificationOnPebble('TOTP Sync', 'The phone could not store the settings. ' +
      'Free some storage on the phone, then open the settings again.');
  }
});

Pebble.addEventListener('webviewclosed', function(event) {
  // There is no response if the page was closed without saving.
  if (event && event.response && settings.save(event.response)) {
    sync.run(true);
  }
});
