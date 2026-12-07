import "three-gpu-pathtracer";

declare module "three-gpu-pathtracer" {
  interface WebGLPathTracer {
    /** Restart the sampling sequence when the scene is reset. */
    stableNoise: boolean;
  }
}
