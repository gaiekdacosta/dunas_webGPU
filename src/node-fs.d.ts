// The tests read the models exported from Blender straight from disk. This is the only part of
// Node they use, declared here so the page's code does not get the rest of Node's types.
declare module 'node:fs' {
  export function readFileSync(path: URL | string): Uint8Array<ArrayBuffer>;
}
