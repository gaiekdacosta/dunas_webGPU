import { readFileSync } from 'node:fs';

/** The contents of a model exported from Blender (public/models/<name>.mesh), for the tests. */
export function readModel(name: string): ArrayBuffer {
  const file = readFileSync(new URL(`../../public/models/${name}.mesh`, import.meta.url));
  return file.buffer.slice(file.byteOffset, file.byteOffset + file.byteLength);
}
