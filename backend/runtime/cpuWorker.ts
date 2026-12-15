import { parentPort } from 'node:worker_threads';
import { classifyVideoSpecs, type ClassifiedSpecs } from '../services/taxonomy.js';
import { classifyVideoMetadata, type VideoClassificationResult } from '../services/videoClassifier.js';

export interface CpuClassifyInputItem {
  id: string;
  name: string;
  width: number;
  height: number;
}

export interface CpuClassifyOutputItem {
  id: string;
  specs: ClassifiedSpecs;
  meta: VideoClassificationResult;
}

if (parentPort) {
  parentPort.on('message', (msg: { taskId: string; items: CpuClassifyInputItem[] }) => {
    try {
      const results: CpuClassifyOutputItem[] = msg.items.map((item) => ({
        id: item.id,
        specs: classifyVideoSpecs(item.name, item.width, item.height),
        meta: classifyVideoMetadata(item.name),
      }));
      parentPort!.postMessage({ taskId: msg.taskId, results });
    } catch (err) {
      parentPort!.postMessage({
        taskId: msg.taskId,
        error: (err as Error).message || 'Worker classification failed',
      });
    }
  });
}
