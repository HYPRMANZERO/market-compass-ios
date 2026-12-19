export function captureScreenFrame(options: {
  request: (constraints: DisplayMediaStreamOptions) => Promise<MediaStream>;
  createVideo: () => HTMLVideoElement;
  createCanvas: () => HTMLCanvasElement;
  isCurrent: () => boolean;
}): Promise<HTMLCanvasElement>;
export function screenTextFromResults(results: unknown): string;
export function reviewedScreenDraft(value: string, remaining: number): string;
