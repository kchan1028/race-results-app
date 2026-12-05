// Next resolves extensionless TypeScript imports. This hook does the same for the freeze driver.
export async function resolve(specifier, context, nextResolve) {
  if (specifier.startsWith('.') && !specifier.includes('.ts') && !specifier.endsWith('.js') && !specifier.endsWith('.mjs')) {
    return nextResolve(`${specifier}.ts`, context);
  }
  return nextResolve(specifier, context);
}
