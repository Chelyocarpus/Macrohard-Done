/**
 * Stops waiting for `work` after `ms` and rejects with a "timed out" error. The request itself may still finish; its
 * answer is then ignored. The timer is always cleared, so nothing is left running after an answer.
 */
export function withTimeout<T>(work: Promise<T>, ms: number): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('The request timed out.')), ms);
    work.then((value) => { clearTimeout(timer); resolve(value); }, (error: unknown) => { clearTimeout(timer); reject(error); });
  });
}
