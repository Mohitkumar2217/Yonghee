/**
 * Base class for every error yonghee throws intentionally.
 *
 * Design rules (see ARCHITECTURE.md §18):
 *  - Every error has a stable `code` for programmatic handling and tests.
 *  - `context` carries structured metadata (package name, version, path, etc.)
 *    instead of being interpolated into the message string, so callers
 *    (like the CLI's error formatter) can decide how to present it.
 *  - We restore the prototype chain explicitly, because TypeScript's
 *    `target` (ES2022) + certain transpilation paths can otherwise break
 *    `instanceof` checks when extending built-ins like Error.
 */
export abstract class MyPmError extends Error {
  /** Stable machine-readable identifier, e.g. "PACKAGE_NOT_FOUND". */
  public abstract readonly code: string;

  /** Structured metadata about what failed — never embed this in `message`. */
  public readonly context: Readonly<Record<string, unknown>> | undefined;

  public constructor(message: string, context?: Record<string, unknown>) {
    super(message);
    this.name = this.constructor.name;
    this.context = context;

    // Restore prototype chain (see class doc comment above).
    Object.setPrototypeOf(this, new.target.prototype);

    // Exclude the constructor itself from the captured stack trace, when available.
    const errorConstructor = Error as ErrorConstructor & {
      captureStackTrace?: (
        targetObject: object,
        constructorOpt?: (...args: unknown[]) => unknown,
      ) => void;
    };
    if (typeof errorConstructor.captureStackTrace === 'function') {
      errorConstructor.captureStackTrace(
        this,
        this.constructor as unknown as (...args: unknown[]) => unknown,
      );
    }
  }
}
