export abstract class MyPmError extends Error { 
  public abstract readonly code: string;
  public readonly context: Readonly<Record<string, unknown>> | undefined;

  public constructor(message: string, context?: Record<string, unknown>) {
    super(message);
    this.name = this.constructor.name;
    this.context = context;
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
