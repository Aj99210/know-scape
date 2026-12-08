'use strict';
// Static smoke checks for the web pages: scripts parse and local links resolve.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const root = path.join(__dirname, '..', '..', 'frontend');
const pages = fs.readdirSync(root).filter((f) => f.endsWith('.html'));
const read = (f) => fs.readFileSync(path.join(root, f), 'utf8');

for (const page of pages) {
  test(`${page}: inline scripts parse`, () => {
    for (const [, attrs, code] of read(page).matchAll(/<script([^>]*)>([\s\S]*?)<\/script>/g)) {
      if (/\bsrc=|type=["'](?!text\/javascript)/.test(attrs)) continue;
      assert.doesNotThrow(() => new vm.Script(code, { filename: page }));
    }
  });

  test(`${page}: declares a language and its page links exist`, () => {
    const html = read(page);
    assert.match(html, /<html[^>]*\blang=/);
    for (const [, target] of html.matchAll(/href="([\w-]+\.html)/g)) {
      assert.ok(fs.existsSync(path.join(root, target)), `${page} links to missing ${target}`);
    }
  });
}

for (const page of pages) {
  test(`${page}: linked stylesheets exist`, () => {
    for (const [, href] of read(page).matchAll(/<link rel="stylesheet" href="(styles\/[^"]+)"/g)) {
      assert.ok(fs.existsSync(path.join(root, href)), `${page} links to missing ${href}`);
    }
  });
}
