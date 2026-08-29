/**
 * Validates a package name against npm's own naming rules.
 *
 * This lives here (rather than only in the future `security/` module)
 * because manifest parsing needs to reject a malformed "name" field at
 * load time — but the same function is intended to be reused by
 * `security/` later for validating *dependency* names before they're
 * ever used to build a filesystem path or registry URL (see
 * ARCHITECTURE.md §10's "package name validation" requirement).
 *
 * Rules (matching npm's actual constraints):
 *  - 1 to 214 characters
 *  - lowercase only
 *  - may be scoped: "@scope/name"
 *  - may contain: letters, digits, hyphens, underscores, dots
 *  - may not start with a dot or underscore
 *  - no leading/trailing whitespace, no URL-unsafe characters
 */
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
