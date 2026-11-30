/**
 * Off-main-thread renderer: receives render jobs in priority order and posts back Float32 buffers
 * (transferred, not copied). Keeps first paint and gameplay frames free of synthesis work.
 */
import { runJob, type RenderJob } from './renderJobs';

interface WorkerScope {
  onmessage: ((e: MessageEvent<RenderJob>) => void) | null;
  postMessage(msg: unknown, transfer: Transferable[]): void;
}

const scope = self as unknown as WorkerScope;

scope.onmessage = (e: MessageEvent<RenderJob>) => {
  const res = runJob(e.data);
  const transfer = res.kind === 'sfx' ? res.variants.map((b) => b.buffer) : res.inten ? [res.main.buffer, res.inten.buffer] : [res.main.buffer];
  scope.postMessage(res, transfer);
};
