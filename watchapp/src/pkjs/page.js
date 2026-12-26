'use strict';

// The settings page, made of Clay's standard components.

var notices = require('./notices');

function escapeHtml(text) {
  return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

function paragraphs(text) {
  return escapeHtml(text).replace(/\n\n/g, '<br><br>').replace(/\n- /g, '<br>- ');
}

var PLACEHOLDER = {
  none: 'https://\u2026',
  saved: 'Empty: keep the saved link',
  invalid: 'https://\u2026'
};

var ABOUT_LINK = {
  none: '',
  saved: '<b>A link is saved.</b> For safety it is not shown here. Leave the field empty to keep ' +
    'it, or paste another link to replace it.<br><br>',
  invalid: '<b>The saved link is not valid.</b> Copy the whole link and paste it again.<br><br>'
};

var REMOVE = {
  type: 'toggle',
  messageKey: 'remove',
  label: 'Remove the link and the codes',
  description: 'Switch this on and save while the app is open on the watch.',
  defaultValue: false
};

// Returns the page. The state of the saved link is 'none', 'saved' or 'invalid'; the link itself
// must not get here.
module.exports = function(link) {
  return [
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
          description: ABOUT_LINK[link] +
            'You get this link from your own server: "publish.py init" and ' +
            '"publish.py link" print it. Setup guide: github.com/fritze-org/pebblente<br><br>' +
            '<b>Treat it like a password.</b> Whoever has it can read all published secrets.',
          attributes: {
            type: 'url',
            placeholder: PLACEHOLDER[link],
            autocomplete: 'off',
            autocorrect: 'off',
            autocapitalize: 'off',
            spellcheck: 'false'
          }
        }
      ].concat(link === 'none' ? [] : [REMOVE])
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
            'without the phone. To remove the codes from the watch, switch on "Remove the link ' +
            'and the codes" and save while the app is open on the watch. If no link is saved, ' +
            'for example on a new phone, saving without a link does the same.'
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
};
