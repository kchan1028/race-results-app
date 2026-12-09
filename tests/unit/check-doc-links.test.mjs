import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const script = fileURLToPath(new URL('../../scripts/check-doc-links.mjs', import.meta.url));

/** Runs the link check in a throwaway git repository holding `files`; returns the links it reports as broken. */
function brokenLinks(files) {
  const dir = mkdtempSync(join(tmpdir(), 'doc-links-'));
  try {
    for (const [name, text] of Object.entries(files)) writeFileSync(join(dir, name), text);
    execFileSync('git', ['init', '-q'], { cwd: dir });
    execFileSync('git', ['add', '.'], { cwd: dir });
    const run = spawnSync(process.execPath, [script], { cwd: dir, encoding: 'utf8' });
    const broken = [...run.stderr.matchAll(/^ {2}\S+: (\S+) \(/gm)].map((m) => m[1]);
    // The check must finish normally: exit 1 with a list of broken links, or exit 0 with none.
    assert.equal(run.status, broken.length ? 1 : 0, run.stderr);
    if (!broken.length) assert.match(run.stdout, /^Documentation links OK/);
    return broken;
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

test('repeated headings take the next free anchor, as GitHub numbers them', () => {
  const doc = '# Overview\n# Overview-1\n# Overview\n\n[a](#overview-2) [b](#overview-3)\n';
  assert.deepEqual(brokenLinks({ 'a.md': doc }), ['#overview-3']);
});

test('HTML anchors in blocks and in text are link targets', () => {
  const doc = '<a name="block"></a>\n\nText <a id="inline"></a> here.\n\n[a](#block) [b](#inline) [c](#none)\n';
  assert.deepEqual(brokenLinks({ 'a.md': doc }), ['#none']);
});

test('a heading over several lines takes its line breaks as spaces', () => {
  const doc = 'Race\nResults\n=======\n\n[a](#race-results) [b](#raceresults) [c](#race)\n';
  assert.deepEqual(brokenLinks({ 'a.md': doc }), ['#raceresults', '#race']);
});

test('a query string is not part of the file name', () => {
  const doc = '[a](b.md?plain=1) [b](b.md?plain=1#intro) [c](missing.md?x=1)\n';
  assert.deepEqual(brokenLinks({ 'a.md': doc, 'b.md': '# Intro\n' }), ['missing.md?x=1']);
});

test('links inside code fences are skipped, and links after them are checked', () => {
  const doc = [
    '~~~', '[x](tilde.md)', '~~~',
    '````md', '```', '[x](nested.md)', '```', '````',
    '> ```', '> [x](quoted.md)', '> ```',
    '>    ```', '> [x](quoted-three-spaces.md)', '>    ```',
    '1. Item', '    - Nested', '        ```', '        [x](nested-list.md)', '        ```',
    '- ```text', '  [x](same-line.md)', '  ```',
    '- - ```', '    [x](two-markers.md)', '    ```',
    '- > ```', '  > [x](quote-in-item.md)', '  > ```',
    '- Item', '  ```', '  > [x](quoted-code-in-list.md)', '  ```', '  [y](after-list-fence.md)',
    '',
    '~~~', '> ~~~', '    ~~~', '[x](literal-closers.md)', '~~~',
    '[y](after-real-closer.md)',
  ].join('\n');
  assert.deepEqual(brokenLinks({ 'a.md': doc }), ['after-list-fence.md', 'after-real-closer.md']);
});

test('a fence inside a parent list item after a nested item is still a fence', () => {
  const doc = ['100. Parent', '     - Child', '', '     ```', '     [x](in-parent.md)', '     ```', '[y](after.md)'].join('\n');
  assert.deepEqual(brokenLinks({ 'a.md': doc }), ['after.md']);
});

test('backticks inside an HTML comment open no fence', () => {
  assert.deepEqual(brokenLinks({ 'a.md': '<!--\n```\n-->\n\n[y](after-comment.md)\n' }), ['after-comment.md']);
});

test('a ``` or ~~~ inside a raw HTML block opens no fence', () => {
  const doc = [
    '<pre>', '~~~', '</pre>', '',
    '<div>', '```', '</div>', '',
    '<details>', '<summary>More</summary>', '', '[y](after-details.md)', '',
    '<pre>~~~</pre>', '[y](after-pre.md)', '',
    '<pre>', '```', '[x](in-pre.md)', '```', '</pre>', '',
    '> <pre>', '', '~~~', '[x](fenced-after-quoted-html.md)', '~~~',
  ].join('\n');
  assert.deepEqual(brokenLinks({ 'a.md': doc }), ['after-details.md', 'after-pre.md']);
});

test('a fence ends with the blockquote or list item it opened in', () => {
  const doc = [
    '> ```', '> [x](in-quote.md)', '', '[y](after-quote.md)',
    '', '- > ~~~', '  > [x](in-item-quote.md)', '>', '> [y](after-item-quote.md)',
    '', '- Item', '', '  ```', '  [x](in-item.md)', '', '[y](after-item.md)',
  ].join('\n');
  assert.deepEqual(brokenLinks({ 'a.md': doc }), ['after-quote.md', 'after-item-quote.md', 'after-item.md']);
});

test('a marker indented four spaces past its container is indented code, not a fence', () => {
  assert.deepEqual(brokenLinks({ 'a.md': 'Text.\n\n    ~~~\n\n[y](after.md)\n' }), ['after.md']);
  assert.deepEqual(brokenLinks({ 'a.md': '- Item\n\n      ~~~\n\n  [y](after-in-item.md)\n' }), ['after-in-item.md']);
});

test('text around a fenced block does not join into a Setext heading', () => {
  assert.deepEqual(brokenLinks({ 'a.md': 'Plain text\n```\ncode\n```\n===\n\n[y](#plain-text)\n' }), ['#plain-text']);
});

test('files with CRLF line endings are read', () => {
  const doc = '# Title\r\n\r\n[a](#title)\r\n[y](missing.md)\r\n```\r\n[x](fenced.md)\r\n```\r\n';
  assert.deepEqual(brokenLinks({ 'a.md': doc }), ['missing.md']);
});
