// Loads the public pages in Node: resolves extensionless TypeScript and turns JSX into JS.
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

import ts from 'typescript';

const here = path.dirname(fileURLToPath(import.meta.url));
const fixtureUrl = pathToFileURL(path.join(here, 'public-official-label-fixtures.mjs')).href;
const serverOnlyUrl = pathToFileURL(path.join(here, '../../node_modules/server-only/empty.js')).href;
const navigationUrl = pathToFileURL(path.join(here, 'public-official-label-navigation.mjs')).href;

export async function resolve(specifier, context, nextResolve) {
  if (specifier === 'server-only') return { url: serverOnlyUrl, shortCircuit: true };
  if (specifier === 'next/navigation') return { url: navigationUrl, shortCircuit: true };
  const bare = specifier.replace(/\.tsx?$/, '');
  if (bare.endsWith('/public-results')) return { url: fixtureUrl, shortCircuit: true };
  if (specifier.startsWith('.') && !path.extname(specifier) && context.parentURL?.startsWith('file:')) {
    const base = path.resolve(path.dirname(fileURLToPath(context.parentURL)), specifier);
    for (const ext of ['.tsx', '.ts']) {
      if (existsSync(base + ext)) return { url: pathToFileURL(base + ext).href, shortCircuit: true };
    }
  }
  return nextResolve(specifier, context);
}

export async function load(url, context, nextLoad) {
  if (url.endsWith('.css')) return { format: 'module', source: 'export default {}', shortCircuit: true };
  if (!url.startsWith('file:') || (!url.endsWith('.tsx') && !url.endsWith('.ts'))) return nextLoad(url, context);
  const source = readFileSync(fileURLToPath(url), 'utf8');
  const { outputText } = ts.transpileModule(source, {
    fileName: url,
    compilerOptions: {
      module: ts.ModuleKind.ESNext,
      target: ts.ScriptTarget.ES2022,
      jsx: ts.JsxEmit.ReactJSX,
    },
  });
  return { format: 'module', source: outputText, shortCircuit: true };
}
