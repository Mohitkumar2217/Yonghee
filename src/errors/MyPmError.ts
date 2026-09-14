export abstract class MyPmError extends Error { 
  public abstract readonly code: string;
 
  public readonly context: Readonly<Record<string, unknown>> | undefined;

  public constructor(message: string, context?: Record<string, unknown>) {
    super(message);
    this.name = this.constructor.name;
    this.context = context;
 
    Object.setPrototypeOf(this, new.target.prototype);
 
    if (typeof Error.captureStackTrace === 'function') {
      Error.captureStackTrace(this, this.constructor);
    }
  }
}
