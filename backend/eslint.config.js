'use strict';
const js = require('@eslint/js');
const globals = { require: 'readonly', module: 'writable', process: 'readonly', Buffer: 'readonly', console: 'readonly', setInterval: 'readonly', setTimeout: 'readonly', clearInterval: 'readonly', clearTimeout: 'readonly', fetch: 'readonly', URLSearchParams: 'readonly', AbortController: 'readonly', __dirname: 'readonly' };
module.exports = [
  { ignores: ['node_modules/**', 'coverage/**', 'data/**'] },
  js.configs.recommended,
  { files: ['**/*.js'], languageOptions: { sourceType: 'commonjs', ecmaVersion: 2023, globals },
    rules: { 'no-unused-vars': ['error', { ignoreRestSiblings: true, argsIgnorePattern: '^(_|next)$' }] } },
];
