/** Retry only document reads interrupted by navigation. Never replay an action. */
export function isNavigationReadError(error: unknown): boolean {
  return error instanceof Error && /Execution context was destroyed|Cannot find context with specified id/iu.test(error.message);
}

export async function readAcrossNavigation<T>(read: () => Promise<T>, wait: () => Promise<void>): Promise<T> {
  for (let attempt = 0; ; attempt += 1) {
    try {
      return await read();
    } catch (error) {
      if (!isNavigationReadError(error) || attempt >= 2) throw error;
      await wait();
    }
  }
}
