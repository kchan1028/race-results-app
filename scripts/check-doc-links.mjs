// Checks every relative link and heading anchor in the repository's tracked Markdown files.
// Run with `node scripts/check-doc-links.mjs`; CI runs it on every pull request, including documentation-only ones.
// External links (http, mailto, tel) are not checked. Exits 1 and lists each broken link.
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, normalize } from 'node:path';

const files = execFileSync('git', ['ls-files', '-z', '*.md'], { encoding: 'utf8' }).split('\0').filter(Boolean);
// -z: unquoted paths, so names with non-ASCII or special characters are read as written.

/** Code blocks and inline code can hold link-like text that is not a link. */
const withoutCode = (text) => text.replace(/```[\s\S]*?```/g, '').replace(/`[^`\n]*`/g, '');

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
    const seen = new Map();
    const text = readFileSync(path, 'utf8').replace(/```[\s\S]*?```/g, '');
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
    for (const heading of headings) {
      const s = slug(heading);
      const n = seen.get(s) ?? 0;
      seen.set(s, n + 1);
      anchors.add(n === 0 ? s : `${s}-${n}`);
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
    const path = hash === -1 ? link : link.slice(0, hash);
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
