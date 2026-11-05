/**
 * Quotes one argument for appending to a shell command line (used for
 * `yonghee run build -- --watch "two words"`). Plain tokens pass through
 * untouched; anything else is wrapped in double quotes with the
 * characters special inside double quotes escaped, POSIX style. Windows
 * cmd.exe treats a few of these differently — an accepted limitation for
 * now, since the common arguments (flags, paths, simple words) are
 * unaffected.
 */
export function quoteShellArg(arg: string): string {
  if (/^[A-Za-z0-9_\-./=:@%+,]+$/.test(arg)) return arg;
  return `"${arg.replace(/(["\\$`])/g, '\\$1')}"`;
}
