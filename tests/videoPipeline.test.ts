import assert from 'node:assert/strict';
import { classifyVideoSpecs } from '../backend/services/taxonomy.js';
import { classifyVideoMetadata, runCorpusEnhancement } from '../backend/services/videoClassifier.js';
import { normalizeVideoName } from '../backend/ml/preprocess.js';
import { fitHierarchicalFamilies, predictFamilyFromModel } from '../backend/ml/layerA_clustering.js';
import { computeDupSignatureJs } from '../backend/database/enterpriseSchema.js';
import { cleanVideoTitle } from '../frontend/services/tags.js';

export function verifyClassifierImports() {
  const specs = classifyVideoSpecs('1080P-Glass-Vertical-Lines-Blue.mp4');
  const meta = classifyVideoMetadata('1080P-Glass-Vertical-Lines-Blue.mp4');
  return { specs, meta, runCorpusEnhancement };
}

function runPipelineUnitSuite() {
  // 1. Taxonomy & format classification
  assert.equal(classifyVideoSpecs('1080P-Glass-Vertical-Lines-Blue.mp4').formatKey, 'CORRUPTED');
  assert.equal(classifyVideoSpecs('1080P-Glass-Vertical-Lines-Blue.mp4', 1920, 1080).formatKey, '1080P');
  assert.equal(classifyVideoSpecs('4K-Grace-Loop.mp4', 3840, 2160).formatKey, '4K');
  assert.equal(classifyVideoSpecs('ULTRAWIDE-Waves.mp4', 2560, 1080).formatKey, 'ULTRAWIDE');
  assert.equal(classifyVideoSpecs('SUPER_ULTRAWIDE-Waves.mp4', 3840, 1080).formatKey, 'SUPER_ULTRAWIDE');
  assert.equal(classifyVideoSpecs('TRIPLE_ULTRAWIDE-Bars.mp4', 5760, 1080).formatKey, 'TRIPLE_ULTRAWIDE');
  assert.equal(classifyVideoSpecs('Vertical-Cross.mp4', 1080, 1920).formatKey, '9:16');
  assert.equal(classifyVideoSpecs('Square-Logo.mp4', 1080, 1080).formatKey, '1:1');
  assert.equal(classifyVideoSpecs('Classic-Slide.mp4', 1440, 1080).formatKey, '4:3');
  const sdSpecs = classifyVideoSpecs('sd-clip.mp4', 854, 480);
  assert.equal(sdSpecs.resolutionKey, 'SD');
  assert.equal(sdSpecs.formatKey, '1080P');

  // 2. Semantic metadata & multi-word event classification
  const metaCeia = classifyVideoMetadata('4K-Santa-Ceia-Pao-e-Vinho-WORSHIPWIDE.mp4');
  assert.ok(metaCeia.categoriaAgrupamento.startsWith('Santa Ceia'));
  assert.ok(metaCeia.nomePrincipal.length > 0);
  assert.ok(Array.isArray(metaCeia.tagsExtraidas));

  const metaEaster = classifyVideoMetadata('ELE-VIVE-Moss-SUPER_ULTRAWIDE-Easter-Páscoa-WORSHIPWIDE.mp4');
  assert.ok(metaEaster.tagsExtraidas.includes('Páscoa'));
  assert.ok(metaEaster.categoriaAgrupamento.length > 0);

  // 3. ML preprocessing & typo normalization
  const prep = normalizeVideoName('4K-Coutdown_Amber_Bege-WORSHIPWIDE.mp4');
  assert.equal(prep.clean_name, 'Countdown Amber Beige');
  assert.equal(prep.theme_stem, 'countdown');

  // 4. Frontend title cleaner
  assert.equal(cleanVideoTitle('4K-Grace_Loop-WORSHIPWIDE_2.mp4'), 'Grace Loop');
  assert.equal(cleanVideoTitle('SUPER_ULTRAWIDE-Neon-1080P-Waves.mov'), 'Neon Waves');
  assert.equal(cleanVideoTitle('   '), '   ');

  // 5. Hierarchical clustering & duplicate signature
  const { assignments, model } = fitHierarchicalFamilies([
    {
      raw_name: '4K-Brushstrokes-Bars-Blue.mp4',
      clean_name: 'Brushstrokes Bars Blue',
      theme_stem: 'brushstrokes bars',
      width: 3840,
      height: 2160,
      aspect_ratio: 1.78,
      format: '16:9',
      quality: '4K',
      status: 'ok',
      mismatch: { diverged: false, reason: '' },
    },
    {
      raw_name: '1080p-Brushstrokes-Bars-Orange.mp4',
      clean_name: 'Brushstrokes Bars Orange',
      theme_stem: 'brushstrokes bars',
      width: 1920,
      height: 1080,
      aspect_ratio: 1.78,
      format: '16:9',
      quality: '1080p',
      status: 'ok',
      mismatch: { diverged: false, reason: '' },
    },
  ]);
  assert.equal(assignments.size, 2);
  const fam = assignments.get('4K-Brushstrokes-Bars-Blue.mp4')!.family;
  assert.equal(assignments.get('1080p-Brushstrokes-Bars-Orange.mp4')!.family, fam);
  assert.equal(predictFamilyFromModel('brushstrokes bars', model).family, fam);
  assert.equal(computeDupSignatureJs('Loop 4K.mp4', 30.4, null), 'loop.mp4|30');

  console.log('videoPipeline.test.ts: all 5 pipeline assertion groups passed.');
}

runPipelineUnitSuite();
