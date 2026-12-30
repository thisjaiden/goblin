/**
 * Logs an error with its contextual label and full stack trace (including file and line numbers).
 * @param context - A short identifier describing where the error occurred.
 * @param error - The thrown value or rejection reason.
 */
export function reportError(context: string, error: unknown): void {
    const details = error instanceof Error ? (error.stack ?? error.message) : String(error);
    console.error(`[Goblin Error] [${context}] ${details}`);
}

/**
 * Attaches a standard rejection handler to a promise so it cannot become an unhandled rejection.
 * @param promise - The promise to guard.
 * @param context - A short identifier describing the operation for error reporting.
 * @returns A promise that resolves to the original result, or `undefined` if it rejected.
 */
export function handlePromise<T>(
    promise: Promise<T> | undefined | null,
    context: string
): Promise<T | undefined> {
    if (!promise || typeof promise.then !== "function") {
        return Promise.resolve(undefined);
    }
    return promise.catch((error: unknown) => {
        reportError(context, error);
        return undefined;
    });
}

/**
 * Wraps an event listener or timer callback so both synchronous errors and async rejections
 * are caught and passed to `reportError` instead of crashing the process.
 * @param context - A short identifier describing the listener or timer.
 * @param fn - The callback function to wrap.
 * @returns A safe wrapper function with the same parameters.
 */
export function safeListener<Args extends unknown[]>(
    context: string,
    fn: (...args: Args) => void | Promise<void>
): (...args: Args) => void {
    return (...args: Args): void => {
        try {
            const result = fn(...args);
            if (result && typeof (result as Promise<void>).catch === "function") {
                (result as Promise<void>).catch((error: unknown) => {
                    reportError(context, error);
                });
            }
        }
        catch (error: unknown) {
            reportError(context, error);
        }
    };
}
