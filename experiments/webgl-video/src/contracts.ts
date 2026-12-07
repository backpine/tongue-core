export type RenderJob = {
  readonly id: string;
  readonly width: number;
  readonly height: number;
  readonly samples: number;
  readonly frame?: number;
  readonly result: string;
};

export type RenderMetrics = {
  readonly id: string;
  readonly frames: number;
  readonly width: number;
  readonly height: number;
  readonly samples: number;
  readonly fps: number;
  readonly seconds: number;
  readonly renderer: string;
  readonly milliseconds: number;
  readonly bytes: number;
  readonly audio: boolean;
};

declare global {
  interface Window {
    videoExperiment: {
      run(job: RenderJob): Promise<RenderMetrics>;
      close(): void;
    };
  }
}
