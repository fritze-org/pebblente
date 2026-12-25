'use strict';

// The settings page, made of Clay's standard components.

var notices = require('./notices');

function escapeHtml(text) {
  return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

function paragraphs(text) {
  return escapeHtml(text).replace(/\n\n/g, '<br><br>').replace(/\n- /g, '<br>- ');
}

module.exports = [
  {
    type: 'heading',
    defaultValue: 'TOTP Sync'
  },
  {
    type: 'section',
    items: [
      {
        type: 'heading',
        defaultValue: 'Codes'
      },
      {
        type: 'input',
        messageKey: 'link',
        label: 'Sync link',
        defaultValue: '',
        description: 'You get this link from your own server: "publish.py init" and ' +
          '"publish.py link" print it. Setup guide: github.com/fritze-org/pebblente<br><br>' +
          '<b>Treat it like a password.</b> Whoever has it can read all published secrets.',
        attributes: {
          type: 'url',
          placeholder: 'https://\u2026',
          autocomplete: 'off',
          autocorrect: 'off',
          autocapitalize: 'off',
          spellcheck: 'false'
        }
      }
    ]
  },
  {
    type: 'section',
    items: [
      {
        type: 'heading',
        defaultValue: 'Watch'
      },
      {
        type: 'select',
        messageKey: 'timeout',
        label: 'Leave the app when not used',
        defaultValue: '0',
        options: [
          {label: 'Off', value: '0'},
          {label: 'After 30 seconds', value: '30'},
          {label: 'After 1 minute', value: '60'},
          {label: 'After 2 minutes', value: '120'},
          {label: 'After 5 minutes', value: '300'}
        ]
      },
      {
        type: 'toggle',
        messageKey: 'wrap',
        label: 'Wrap around at the ends of the list',
        defaultValue: false
      }
    ]
  },
  {
    type: 'submit',
    defaultValue: 'Save'
  },
  {
    type: 'section',
    items: [
      {
        type: 'heading',
        defaultValue: 'What is stored where'
      },
      {
        type: 'text',
        defaultValue: 'The phone keeps the sync link and the encrypted file. Together they ' +
          'reveal the secrets. The watch keeps the secrets unencrypted, so that it works ' +
          'without the phone. To remove the codes from the watch, delete the sync link here ' +
          'and save while the app is open on the watch. Saving without a link always does this, ' +
          'also on a new phone.'
      },
      {
        type: 'text',
        defaultValue: 'TOTP Sync is an independent open source project. It is not affiliated ' +
          'with, or approved by, Ente or Pebble.'
      }
    ]
  },
  {
    type: 'section',
    items: [
      {
        type: 'heading',
        defaultValue: 'Licenses'
      },
      {
        type: 'text',
        defaultValue: '<small>TOTP Sync: Copyright (c) 2026, fritze-org. BSD 3-Clause License, ' +
          'see github.com/fritze-org/pebblente<br><br>' + paragraphs(notices) + '</small>'
      }
    ]
  }
];
