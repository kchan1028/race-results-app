// Checks every relative link and heading anchor in the repository's tracked Markdown files.
// Run with `node scripts/check-doc-links.mjs`; CI runs it on every pull request, including documentation-only ones.
// External links (http, mailto, tel) are not checked. Exits 1 and lists each broken link.
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, normalize } from 'node:path';

const files = execFileSync('git', ['ls-files', '-z', '*.md'], { encoding: 'utf8' }).split('\0').filter(Boolean);
// -z: unquoted paths, so names with non-ASCII or special characters are read as written.

/**
 * Drops fenced code blocks (``` or ~~~), following CommonMark closely enough for documentation:
 * - a fence closes on the same character repeated at least as often, at the fence's own > depth and
 *   indented at most three spaces past its container, or when its container ends:
 *   the blockquote it opened in, or the list item (a line indented less than the item's content);
 * - a fence may follow > markers and list markers, as in "> ```", "- ```text" or "- > ```";
 * - a marker indented four or more spaces past its container's content is indented code, not a fence.
 * A raw HTML block (<pre>, <!-- -->, <div> and the like) is plain text, so a ``` inside it opens nothing.
 * Dropped lines become blank lines, so text either side of a block cannot join into a Setext heading.
 */
// CommonMark's HTML block tag names: a block opened by one of these runs to the next blank line.
const HTML_BLOCK_TAGS =
  'address|article|aside|base|basefont|blockquote|body|caption|center|col|colgroup|dd|details|dialog|dir|div|dl|dt|' +
  'fieldset|figcaption|figure|footer|form|frame|frameset|h[1-6]|head|header|hr|html|iframe|legend|li|link|main|menu|' +
  'menuitem|nav|noframes|ol|optgroup|option|p|param|search|section|summary|table|tbody|td|tfoot|th|thead|title|tr|track|ul';

/** If `rest` opens a CommonMark HTML block, returns what ends it: a pattern for its closing line, or 'blank'. */
function htmlBlockEnd(rest, afterBlank) {
  const html = rest.match(/^[ \t]{0,3}(<[\s\S]*)$/)?.[1];
  if (!html) return null;
  const raw = html.match(/^<(pre|script|style|textarea)(?=[\s>]|$)/i)?.[1];
  if (raw) return new RegExp(`</${raw}>`, 'i');
  if (html.startsWith('<!--')) return /-->/;
  if (html.startsWith('<?')) return /\?>/;
  if (html.startsWith('<![CDATA[')) return /\]\]>/;
  if (/^<![A-Za-z]/.test(html)) return />/;
  if (new RegExp(`^</?(?:${HTML_BLOCK_TAGS})(?=[\\s/>]|$)`, 'i').test(html)) return 'blank';
  // Any other complete tag alone on its line, except where it would continue a paragraph.
  if (afterBlank && /^<\/?[A-Za-z][A-Za-z0-9-]*(?:\s[^<>]*)?\/?>\s*$/.test(html)) return 'blank';
  return null;
}

function withoutFences(text) {
  const width = (s) => s.replace(/\t/g, '    ').length;
  const leadOf = (s) => width(s.match(/^[ \t]*/)[0]);
  // Strips up to `max` blockquote markers, each with its optional following space: [markers found, rest of line].
  const unquote = (line, max = Infinity) => {
    let depth = 0;
    let rest = line;
    for (let m; depth < max && (m = rest.match(/^[ \t]{0,3}>[ \t]?/)); depth++) rest = rest.slice(m[0].length);
    return [depth, rest];
  };
  // The open fence: { marker, outer: > count before any list marker, inner: > count after it,
  // itemIndent: content column of the list item holding those inner >, minIndent: indent a line needs to stay inside }
  let fence = null;
  // The open HTML block: { end: a pattern for its closing line, or 'blank'; depth: > count; minIndent: as for a fence }
  let html = null;
  let afterBlank = true; // no paragraph is open: the previous line was blank, a fence, or the start of the file
  const items = []; // open list items, outermost first: { column: content column, depth: > count }
  return text
    .split(/\r\n|\r|\n|\u2028|\u2029/)
    .map((line) => {
      if (fence) {
        // Only the fence's own > markers are container; anything after them, > included, is code.
        let [depth, body] = unquote(line, fence.outer);
        let inside = depth === fence.outer;
        if (inside && fence.inner) {
          // A blockquote opened inside a list item ("- > ```") keeps its > indented to the item's content.
          inside = leadOf(body) >= fence.itemIndent;
          if (inside) [depth, body] = unquote(body.trimStart(), fence.inner);
          inside &&= depth === fence.inner;
        }
        const lead = leadOf(body);
        if (inside && !(body.trim() && lead < fence.minIndent)) {
          const close = body.match(/^[ \t]*(`{3,}|~{3,})[ \t]*$/)?.[1];
          if (close && lead - fence.minIndent <= 3 && close[0] === fence.marker[0] && close.length >= fence.marker.length) fence = null;
          afterBlank = true;
          return '';
        }
        fence = null; // its blockquote or list item ended; read this line afresh
      }
      if (html) {
        const [depth, body] = unquote(line, html.depth);
        if (depth === html.depth && !(body.trim() && leadOf(body) < html.minIndent)) {
          if (html.end === 'blank' ? !body.trim() : html.end.test(body)) html = null;
          afterBlank = !body.trim();
          return line;
        }
        html = null; // its blockquote or list item ended; read this line afresh
      }
      const [depth, body] = unquote(line);
      const lead = leadOf(body);
      // A non-blank line closes the items it is not inside: another > depth, or indented less than their content.
      if (body.trim()) while (items.length && (items.at(-1).depth !== depth || lead < items.at(-1).column)) items.pop();
      // Every list marker that opens the line starts an item, as in "- - ```".
      let item = '';
      for (let m; (m = body.slice(item.length).match(/^[ \t]*(?:[-*+]|\d{1,9}[.)])(?:[ \t]+|$)/)); ) {
        item += m[0];
        items.push({ column: width(item), depth });
      }
      const itemColumn = items.at(-1)?.column ?? -1;
      // A blockquote can open inside a list item, as in "- > ```"; such a fence ends only with its blockquote.
      const [inner, rest] = item ? unquote(body.slice(item.length)) : [0, body];
      const blockEnd = htmlBlockEnd(rest, afterBlank);
      afterBlank = !body.trim();
      if (blockEnd) {
        // The opening line can also close it, as in <pre>~~~</pre> or <!-- note -->.
        const closesHere = blockEnd !== 'blank' && blockEnd.test(rest.trimStart().slice(2));
        html = closesHere ? null : { end: blockEnd, depth: depth + inner, minIndent: inner || itemColumn < 0 ? 0 : itemColumn };
        return line;
      }
      const open = rest.match(/^([ \t]*)(`{3,}|~{3,})([\s\S]*)$/);
      if (!open || (open[2][0] === '`' && open[3].includes('`'))) return line;
      const column = inner ? width(open[1]) : width(item + open[1]);
      // Four or more spaces past the container's content column is indented code, not a fence.
      const base = !inner && itemColumn >= 0 && column >= itemColumn ? itemColumn : 0;
      if (column - base > 3) return line;
      fence = { marker: open[2], outer: depth, inner, itemIndent: inner ? width(item) : 0, minIndent: base };
      return '';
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
