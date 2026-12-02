export interface ChunkJob {
  /** Chunk coordinates in the world grid of its level. */
  cx: number;
  cz: number;
  /** Slot inside the toroidal level texture. */
  slotX: number;
  slotZ: number;
}

const mod = (a: number, n: number) => ((a % n) + n) % n;

/**
 * Sliding window of chunks around the camera for one clipmap level.
 * Chunks live in a toroidal texture: a chunk always maps to the same slot,
 * so only chunks entering the window have to be generated.
 */
export class ChunkWindow {
  originX = NaN;
  originZ = NaN;

  constructor(private readonly size = 4) {}

  /** Moves the window to the camera (in chunk units) and returns the chunks to generate. */
  update(camX: number, camZ: number): ChunkJob[] {
    const half = this.size / 2;
    const ox = Math.round(camX) - half;
    const oz = Math.round(camZ) - half;
    const jobs: ChunkJob[] = [];
    if (ox === this.originX && oz === this.originZ) return jobs;

    for (let cz = oz; cz < oz + this.size; cz++) {
      for (let cx = ox; cx < ox + this.size; cx++) {
        const kept =
          cx >= this.originX && cx < this.originX + this.size &&
          cz >= this.originZ && cz < this.originZ + this.size;
        if (!kept) jobs.push({ cx, cz, slotX: mod(cx, this.size), slotZ: mod(cz, this.size) });
      }
    }
    this.originX = ox;
    this.originZ = oz;
    return jobs;
  }
}
