import { migrate } from '../backend/database/db.js';
import { classifyVideoMetadata, runCorpusEnhancement } from '../backend/services/videoClassifier.js';
import { classifyVideoSpecs } from '../backend/services/taxonomy.js';

export function verifyClassifierImports() {
  migrate();
  const specs = classifyVideoSpecs('1080P-Glass-Vertical-Lines-Blue.mp4');
  const meta = classifyVideoMetadata('1080P-Glass-Vertical-Lines-Blue.mp4');
  return { specs, meta, runCorpusEnhancement };
}
