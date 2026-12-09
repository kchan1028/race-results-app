// @covers scripts/check-doc-links.mjs
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { expect, test } from '@playwright/test';

const script = join(process.cwd(), 'scripts/check-doc-links.mjs');

// The checker only reads git-tracked Markdown, so each case is its own repository.
function brokenLinks(files: Record<string, string>): string[] {
  const dir = mkdtempSync(join(tmpdir(), 'doc-links-'));
  try {
    for (const [name, text] of Object.entries(files)) writeFileSync(join(dir, name), text);
    execFileSync('git', ['init', '-q'], { cwd: dir });
    execFileSync('git', ['add', '.'], { cwd: dir });
    const run = spawnSync(process.execPath, [script], { cwd: dir, encoding: 'utf8' });
    const broken = [...run.stderr.matchAll(/^ {2}\S+: (\S+) \(/gm)].map((match) => match[1]);
    expect(run.status, run.stderr).toBe(broken.length ? 1 : 0);
    if (broken.length === 0) expect(run.stdout).toMatch(/^Documentation links OK/);
    return broken;
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

test('tracked Markdown in this repository has no broken relative links @smoke', () => {
  const run = spawnSync(process.execPath, [script], { encoding: 'utf8' });
  expect(run.status, run.stderr).toBe(0);
  expect(run.stdout.trim()).toMatch(/^Documentation links OK: [1-9]\d* Markdown files checked\.$/);
});

test('repeated headings, HTML anchors and query strings resolve like GitHub @smoke', () => {
  const doc = [
    '# Overview',
    '# Overview-1',
    '# Overview',
    '',
    '<a name="block"></a>',
    '',
    'Text <a id="inline"></a> here.',
    '',
    '[a](#overview-2) [b](#overview-3) [c](#block) [d](#inline) [e](#none)',
    '[f](other.md?plain=1) [g](other.md?plain=1#intro) [h](missing.md?x=1)',
  ].join('\n');

  expect(brokenLinks({ 'a.md': doc, 'other.md': '# Intro\n' })).toEqual([
    '#overview-3',
    '#none',
    'missing.md?x=1',
  ]);
});

test('a fence, an HTML block or a comment does not hide the link after it @smoke', () => {
  const doc = [
    '~~~',
    '[x](tilde.md)',
    '~~~',
    '[y](after-tilde.md)',
    '',
    '<!--',
    '```',
    '-->',
    '',
    '[y](after-comment.md)',
    '',
    '<pre>',
    '~~~',
    '[x](inside-pre.md)',
    '~~~',
    '</pre>',
    '',
    '[y](after-html.md)',
    '',
    '<div>',
    '```',
    '[x](inside-div.md)',
    '```',
    '</div>',
    '',
    '[y](after-div.md)',
  ].join('\n');

  expect(brokenLinks({ 'a.md': doc })).toEqual(['after-tilde.md', 'after-comment.md', 'after-html.md', 'after-div.md']);
});

test('a fence ends with its quote or list, and an indented marker is not a fence', () => {
  const doc = [
    '> ```',
    '> [x](in-quote.md)',
    '',
    '[y](after-quote.md)',
    '',
    '- Item',
    '',
    '  ```',
    '  [x](in-item.md)',
    '',
    '[y](after-item.md)',
    '',
    '100. Parent',
    '     - Child',
    '',
    '     ```',
    '     [x](in-parent.md)',
    '     ```',
    '[y](after-parent.md)',
    '',
    'Text.',
    '',
    '    ~~~',
    '',
    '[y](after-indent.md)',
    '',
    'Plain text',
    '```',
    'code',
    '```',
    '===',
    '',
    '[y](#plain-text)',
  ].join('\n');

  expect(brokenLinks({ 'a.md': doc })).toEqual([
    'after-quote.md',
    'after-item.md',
    'after-parent.md',
    'after-indent.md',
    '#plain-text',
  ]);
});

test('a heading split over lines keeps the space, including in a CRLF file', () => {
  const doc = 'Race\r\nResults\r\n=======\r\n\r\n[a](#race-results)\r\n[b](#raceresults)\r\n[c](#race)\r\n';
  expect(brokenLinks({ 'a.md': doc })).toEqual(['#raceresults', '#race']);
});
