 
const UNSCOPED_NAME_PATTERN = /^[a-z0-9][a-z0-9._-]*$/;
const SCOPE_PATTERN = /^@[a-z0-9][a-z0-9._-]*$/;

export function isValidPackageName(name: string): boolean {
  if (typeof name !== 'string') return false;
  if (name.length === 0 || name.length > 214) return false;
  if (name !== name.toLowerCase()) return false;
  if (name.trim() !== name) return false;

  if (name.startsWith('@')) {
    const slashIndex = name.indexOf('/');
    if (slashIndex === -1) return false;
    const scope = name.slice(0, slashIndex);
    const rest = name.slice(slashIndex + 1);
    return SCOPE_PATTERN.test(scope) && UNSCOPED_NAME_PATTERN.test(rest) && rest.length > 0;
  }

  return UNSCOPED_NAME_PATTERN.test(name);
}
