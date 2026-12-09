// Checks every relative link and heading anchor in the repository's tracked Markdown files.
// Run with `node scripts/check-doc-links.mjs`; CI runs it on every pull request, including documentation-only ones.
// External links (http, mailto, tel) are not checked. Exits 1 and lists each broken link.
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, normalize } from 'node:path';

const files = execFileSync('git', ['ls-files', '-z', '*.md'], { encoding: 'utf8' }).split('\0').filter(Boolean);
// -z: unquoted paths, so names with non-ASCII or special characters are read as written.

/**
 * Drops fenced code blocks: ``` or ~~~, closed by the same character repeated at least as often,
 * by the end of the blockquote the fence opened in, or by the end of the file.
 * Fences may sit in blockquotes (> ```). Outside a list a fence is indented at most three spaces
 * (four or more is indented code); inside a list item it may be indented further.
 */
function withoutFences(text) {
  let fence = null; // { marker, depth }: the opening fence and how many > it sits inside
  let inList = false;
  return text
    .split(/\r\n|\r|\n|\u2028|\u2029/)
    .filter((line) => {
      const [, quotes, indent, marker, rest] = line.match(/^((?:[ \t]*>)*)([ \t]*)(`{3,}|~{3,})?([\s\S]*)$/);
      const depth = quotes.split('>').length - 1;
      if (fence && depth < fence.depth) fence = null;
      if (!fence) {
        const content = indent + (marker ?? '') + rest;
        if (/^[ \t]*([-*+]|\d+[.)])([ \t]|$)/.test(content)) inList = true;
        else if (content.trim() && !indent) inList = false;
        const fenceIndentOk = inList || indent.replace(/\t/g, '    ').length <= 3;
        if (marker && fenceIndentOk && !(marker[0] === '`' && rest.includes('`'))) fence = { marker, depth };
        return !fence;
      }
      if (marker && marker[0] === fence.marker[0] && marker.length >= fence.marker.length && !rest.trim()) fence = null;
      return false;
    })
    .join('\n');
}

/** Code blocks and inline code can hold link-like text that is not a link. */
const withoutCode = (text) => withoutFences(text).replace(/`[^`\n]*`/g, '');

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
    const text = withoutFences(readFileSync(path, 'utf8'));
    // ATX headings (# Title) and Setext headings (Title underlined with === or ---), in document order.
    const headings = [];
    const lines = text.split('\n');
    lines.forEach((line, i) => {
      const atx = line.match(/^ {0,3}#{1,6}\s+(.*?)\s*#*\s*$/);
      if (atx) return headings.push(atx[1]);
      const prev = lines[i - 1];
      if (i > 0 && /^ {0,3}(=+|-+)\s*$/.test(line) && prev.trim() && !/^\s*([#>|*+-]|\d+[.)]\s)/.test(prev)) {
        headings.push(prev.trim());
      }
    });
    // Repeated headings get -1, -2 and so on, skipping any anchor already taken (as GitHub does):
    // Overview, Overview-1, Overview gives overview, overview-1, overview-2.
    const counts = new Map();
    for (const heading of headings) {
      const base = slug(heading);
      let anchor = base;
      while (anchors.has(anchor)) {
        const n = (counts.get(base) ?? 0) + 1;
        counts.set(base, n);
        anchor = `${base}-${n}`;
      }
      anchors.add(anchor);
    }
    for (const [, id] of text.matchAll(/<a\s+(?:name|id)="([^"]+)"/g)) anchors.add(id);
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
