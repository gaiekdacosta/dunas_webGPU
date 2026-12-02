import { mat4, type Mat4 } from 'wgpu-matrix';
import type { Controls } from '../input/controls';

export const FOV = Math.PI / 3;
/** Near plane distance, in meters. */
export const NEAR = 0.1;
const LOOK_SPEED = 0.0025;
const MAX_PITCH = 1.5;

type Vec3 = [number, number, number];

/** The player's eyes: where they are and where they look. */
export class Camera {
  position: Vec3 = [0, 0, 0];
  yaw = 0;
  pitch = -0.04;
  /** Tilt of the horizon, in radians; positive leans to the right. */
  roll = 0;
  /** Vertical field of view, in radians. */
  fov = FOV;
  /** Extra pitch that comes from the body, in radians: negative while the head drops to read the watch. */
  nod = 0;

  forward(): Vec3 {
    const pitch = Math.min(Math.max(this.pitch + this.nod, -MAX_PITCH), MAX_PITCH);
    const c = Math.cos(pitch);
    return [Math.sin(this.yaw) * c, Math.sin(pitch), -Math.cos(this.yaw) * c];
  }

  /** Takes view space (x to the right, y up, -z ahead) to world directions. */
  toWorld(): Mat4 {
    return mat4.inverse(this.view());
  }

  /** Turns the view with the mouse or a touch drag. */
  look(controls: Controls): void {
    const [lookX, lookY] = controls.consumeLook();
    this.yaw += lookX * LOOK_SPEED;
    this.pitch = Math.min(Math.max(this.pitch - lookY * LOOK_SPEED, -MAX_PITCH), MAX_PITCH);
  }

  /**
   * View-projection relative to the camera position (no translation), reversed infinite Z.
   * `jitter` shifts the image by a sub-pixel offset, in clip units.
   */
  viewProjection(aspect: number, jitter: [number, number] = [0, 0]): Mat4 {
    const projection = mat4.perspectiveReverseZ(this.fov, aspect, NEAR);
    projection[8] -= jitter[0]; // clip.w is -z, so this adds jitter * w to clip.xy
    projection[9] -= jitter[1];
    return mat4.multiply(projection, this.view());
  }

  private view(): Mat4 {
    // Leaning tips the up vector towards the right-hand side.
    const lean = Math.sin(this.roll);
    const up = [Math.cos(this.yaw) * lean, Math.cos(this.roll), Math.sin(this.yaw) * lean];
    return mat4.lookAt([0, 0, 0], this.forward(), up);
  }
}
