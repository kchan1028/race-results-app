// Checks every relative link and heading anchor in the repository's tracked Markdown files.
// Run with `node scripts/check-doc-links.mjs`; CI runs it on every pull request, including documentation-only ones.
// External links (http, mailto, tel) are not checked. Exits 1 and lists each broken link.
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, normalize } from 'node:path';
import MarkdownIt from 'markdown-it';

const files = execFileSync('git', ['ls-files', '-z', '*.md'], { encoding: 'utf8' }).split('\0').filter(Boolean);
// -z: unquoted paths, so names with non-ASCII or special characters are read as written.

// A CommonMark parser finds code blocks and headings exactly as GitHub does, including fences inside
// blockquotes and list items, and ``` inside raw HTML blocks (hence html: true), which opens no fence.
const markdown = new MarkdownIt({ html: true });

/**
 * Parses Markdown into: the text with code blocks and raw HTML blocks blanked out (line count kept),
 * since GitHub renders no Markdown links inside them; the heading texts in order; and the ids of
 * <a name="..."> or <a id="..."> anchors written in HTML.
 */
function parse(source) {
  const lines = source.split(/\r\n|\r|\n/);
  const tokens = markdown.parse(source, {});
  const headings = [];
  const htmlIds = [];
  const readIds = (html) => htmlIds.push(...[...html.matchAll(/<a\s+(?:name|id)="([^"]+)"/g)].map((m) => m[1]));
  tokens.forEach((token, i) => {
    if (['fence', 'code_block', 'html_block'].includes(token.type) && token.map) {
      for (let line = token.map[0]; line < token.map[1]; line++) lines[line] = '';
    }
    if (token.type === 'html_block') readIds(token.content);
    if (token.type === 'inline') token.children.filter((c) => c.type === 'html_inline').forEach((c) => readIds(c.content));
    if (token.type === 'heading_open') headings.push(tokens[i + 1].content);
  });
  return { text: lines.join('\n'), headings, htmlIds };
}

/** Code, inline code and raw HTML can hold link-like text that is not a Markdown link. */
const withoutCode = (text) => parse(text).text.replace(/`[^`\n]*`/g, '');

/** GitHub's heading anchor: lower case, links reduced to their text, punctuation dropped (underscores and hyphens kept), spaces to hyphens. */
function slug(heading) {
  return heading
    .trim()
    .toLowerCase()
    .replace(/<[^>]+>/g, '')
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/[`*~]/g, '')
    .replace(/[^\p{L}\p{N}_\- ]/gu, '')
    .replace(/ /g, '-');
}

const anchorCache = new Map();
function anchorsOf(path) {
  if (!anchorCache.has(path)) {
    const anchors = new Set();
    const { headings, htmlIds } = parse(readFileSync(path, 'utf8'));
    // Repeated headings get -1, -2 and so on, skipping any anchor already taken (as GitHub does):
    // Overview, Overview-1, Overview gives overview, overview-1, overview-2.
    const counts = new Map();
    const aliases = [];
    for (const heading of headings) {
      // A heading spread over several lines (Setext) is read with its line breaks as spaces.
      const base = slug(heading.replace(/\s*\n\s*/g, ' '));
      let anchor = base;
      while (anchors.has(anchor)) {
        const n = (counts.get(base) ?? 0) + 1;
        counts.set(base, n);
        anchor = `${base}-${n}`;
      }
      anchors.add(anchor);
      // GitHub does not document whether it drops such a line break instead, so that form is accepted too.
      if (heading.includes('\n')) aliases.push(slug(heading));
    }
    for (const id of [...aliases, ...htmlIds]) anchors.add(id);
    anchorCache.set(path, anchors);
  }
  return anchorCache.get(path);
}

const problems = [];
for (const file of files) {
  const text = withoutCode(readFileSync(file, 'utf8'));
  // Destinations may be bare or wrapped in angle brackets (CommonMark), which allows spaces.
  // Titles may use double quotes, single quotes or parentheses.
  const targets = [
    ...text.matchAll(/\]\(<([^>\n]+)>(?:\s+(?:"[^"]*"|'[^']*'|\([^)]*\)))?\)/g),
    // Bare destinations may contain balanced parentheses, such as results(final).md.
    ...text.matchAll(/\]\(((?:[^()\s<]|\([^()\s]*\))(?:[^()\s]|\([^()\s]*\))*)(?:\s+(?:"[^"]*"|'[^']*'|\([^)]*\)))?\)/g),
    ...text.matchAll(/^ {0,3}\[[^\]]+\]:\s*<([^>\n]+)>/gm),
    ...text.matchAll(/^ {0,3}\[[^\]]+\]:\s*([^\s<]\S*)/gm),
  ].map((m) => m[1]);
  for (const link of targets) {
    if (/^(https?:|mailto:|tel:)/.test(link)) continue;
    const hash = link.indexOf('#');
    // A query string (file.md?plain=1) is not part of the file name.
    const path = (hash === -1 ? link : link.slice(0, hash)).replace(/\?.*$/, '');
    const rawFragment = hash === -1 ? '' : link.slice(hash + 1);
    // Compare the decoded fragment with heading slugs, so #caf%C3%A9 matches a heading named Café.
    let fragment = rawFragment;
    try { fragment = decodeURIComponent(rawFragment); } catch {}
    // Decode each path segment fully, so race%23results.md finds race#results.md.
    let decoded;
    try { decoded = path.split('/').map(decodeURIComponent).join('/'); } catch {
      problems.push(`${file}: ${link} (malformed percent-encoding)`);
      continue;
    }
    const target = path ? normalize(join(dirname(file), decoded)) : file;
    if (!existsSync(target)) {
      problems.push(`${file}: ${link} (file not found)`);
      continue;
    }
    if (fragment && target.endsWith('.md') && statSync(target).isFile() && !anchorsOf(target).has(fragment)) {
      problems.push(`${file}: ${link} (heading not found)`);
    }
  }
}

if (problems.length > 0) {
  console.error(`Broken documentation links (${problems.length}):\n${problems.map((p) => `  ${p}`).join('\n')}`);
  process.exit(1);
}
console.log(`Documentation links OK: ${files.length} Markdown files checked.`);
