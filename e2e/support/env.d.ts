// The few pieces of Node the tests use. The Node type package is left out on purpose: installed, its global types would also
// apply to the app's own code (setTimeout and process would type-check as if the app ran in Node).
declare const process: { env: Record<string, string | undefined> };

declare const Buffer: { from(text: string): Uint8Array & { readonly __buffer?: never } };

declare module 'node:child_process' {
  export function execFileSync(file: string, args: string[], options: { input?: string; encoding: 'utf8'; timeout: number }): string;
  export function execFile(file: string, args: string[], options: { timeout: number }, done: (error: Error | null) => void): { stdin: { end(text: string): void } | null };
}

declare module 'node:fs' {
  export function readFileSync(path: string, encoding: 'utf8'): string;
}
