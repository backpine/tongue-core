declare module "signalsmith-stretch" {
  export interface StretchNode extends AudioWorkletNode {
    addBuffers(channels: Float32Array<ArrayBuffer>[], transfer: ArrayBuffer[]): Promise<number>;
    configure(options: { blockMs: number; intervalMs: number; splitComputation: boolean }): Promise<void>;
    dropBuffers(before?: number): Promise<{ start: number; end: number }>;
    latency(): Promise<number>;
    schedule(change: { active: boolean; output?: number; input?: number; rate?: number; semitones?: number }): Promise<unknown>;
  }

  export default function createStretch(context: AudioContext): Promise<StretchNode>;
}
