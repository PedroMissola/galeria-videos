import { describe, it, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

// Isolate DATA_DIR BEFORE dynamically importing any backend module that opens SQLite
const tmpDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'galeria-unit-test-'));
process.env.DATA_DIR = tmpDataDir;

const { classifyVideoSpecs, normalizeFormatFilter, CANONICAL_FORMAT_LABELS } = await import(
  '../../backend/services/taxonomy.js'
);
const { classifyVideoMetadata } = await import('../../backend/services/videoClassifier.js');
const {
  stripDiacritics,
  parseResolution,
  classifyTechnicalTruth,
  detectNameFormatMismatch,
  normalizeVideoName,
  preprocessInventory,
} = await import('../../backend/ml/preprocess.js');
const { fitHierarchicalFamilies, predictFamilyFromModel } = await import(
  '../../backend/ml/layerA_clustering.js'
);
const {
  OnlineSGDClassifier,
  extractColorsAndModifiers,
  detectLanguage,
  bootstrapFunctionalCategory,
  fuzzyRatio,
  FUNCTIONAL_CATEGORIES,
} = await import('../../backend/ml/layerB_classifier.js');
const { HybridSearchEngine } = await import('../../backend/ml/layerC_search.js');
const { buildFtsQuery } = await import('../../backend/services/catalogService.js');
const { mapVideo, formatBytes, formatDuration } = await import('../../backend/database/mappers.js');
const { computeDupSignatureJs } = await import('../../backend/database/enterpriseSchema.js');
const { cleanVideoTitle } = await import('../../frontend/services/tags.js');
const {
  DEFAULT_STUDIO_CONFIG,
  areConfigsEqual,
  configToCssFilter,
  configToObjectFit,
  formatTimecode,
} = await import('../../frontend/services/studioConfig.js');
const { closeDatabases } = await import('../../backend/database/db.js');

after(() => {
  closeDatabases();
  try {
    fs.rmSync(tmpDataDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  } catch {}
});

describe('Unit & Pure Logic Audit Suite', () => {
  describe('1. taxonomy.ts — classifyVideoSpecs & normalizeFormatFilter', () => {
    it('classifies all 11 FormatKeys strictly from pixel dimensions', () => {
      const cases: Array<[string, number, number, string, string]> = [
        ['fhd.mp4', 1920, 1080, '1080P', '16:9'],
        ['uhd.mp4', 3840, 2160, '4K', '16:9'],
        ['qhd.mp4', 2560, 1440, '1440P', '16:9'],
        ['hd.mp4', 1280, 720, '720P', '16:9'],
        ['vert.mp4', 1080, 1920, '9:16', '9:16'],
        ['sq.mp4', 1080, 1080, '1:1', '1:1'],
        ['std.mp4', 1440, 1080, '4:3', '4:3'],
        ['uw.mp4', 2560, 1080, 'ULTRAWIDE', '21:9'],
        ['suw.mp4', 3840, 1080, 'SUPER_ULTRAWIDE', '32:9'],
        ['tuw.mp4', 5760, 1080, 'TRIPLE_ULTRAWIDE', '48:9'],
        ['bad.mp4', 0, 0, 'CORRUPTED', 'unknown'],
      ];

      assert.equal(Object.keys(CANONICAL_FORMAT_LABELS).length, 11);
      for (const [name, w, h, expectedFmt, expectedAr] of cases) {
        const res = classifyVideoSpecs(name, w, h);
        assert.equal(res.formatKey, expectedFmt, `${name} (${w}x${h}) formatKey`);
        assert.equal(res.aspectRatioKey, expectedAr, `${name} (${w}x${h}) aspectRatioKey`);
      }
    });

    it('handles boundary aspect ratios accurately', () => {
      assert.equal(classifyVideoSpecs('b1.mp4', 4000, 1000).formatKey, 'TRIPLE_ULTRAWIDE'); // 4.0
      assert.equal(classifyVideoSpecs('b2.mp4', 3990, 1000).formatKey, 'SUPER_ULTRAWIDE'); // 3.99
      assert.equal(classifyVideoSpecs('b3.mp4', 3000, 1000).formatKey, 'SUPER_ULTRAWIDE'); // 3.0
      assert.equal(classifyVideoSpecs('b4.mp4', 2100, 1000).formatKey, 'ULTRAWIDE'); // 2.1
      assert.equal(classifyVideoSpecs('b5.mp4', 750, 1000).formatKey, '9:16'); // 0.75
      assert.equal(classifyVideoSpecs('b6.mp4', 900, 1000).formatKey, '1:1'); // 0.9
      assert.equal(classifyVideoSpecs('b7.mp4', 1100, 1000).formatKey, '1:1'); // 1.1
      assert.equal(classifyVideoSpecs('b8.mp4', 1250, 1000).formatKey, '4:3'); // 1.25
      assert.equal(classifyVideoSpecs('b9.mp4', 1450, 1000).formatKey, '4:3'); // 1.45
    });

    it('ignores misleading filename prefixes when pixels say 16:9 1080p', () => {
      const specs = classifyVideoSpecs('TRIPLE-SUPERWIDE-4K-Vertical-Loop.mp4', 1920, 1080);
      assert.equal(specs.formatKey, '1080P');
      assert.equal(specs.isUltrawide, false);
      assert.equal(specs.is4K, false);
      assert.equal(specs.isVertical, false);
      assert.equal(specs.is1080p, true);
    });

    it('quarantines 0x0, negative, or NaN dimensions as CORRUPTED', () => {
      for (const [w, h] of [
        [0, 0],
        [1920, 0],
        [0, 1080],
        [-1920, 1080],
        [Number.NaN, 1080],
      ]) {
        const res = classifyVideoSpecs('broken.mp4', w, h);
        assert.equal(res.isCorrupted, true);
        assert.equal(res.formatKey, 'CORRUPTED');
        assert.equal(res.resolutionKey, 'UNKNOWN');
      }
    });

    it('exposes SD resolutionKey for <720p widescreen while defaulting formatKey to 1080P', () => {
      const sd = classifyVideoSpecs('sd-loop.mp4', 640, 360);
      assert.equal(sd.resolutionKey, 'SD');
      assert.equal(sd.aspectRatioKey, '16:9');
      assert.equal(sd.formatKey, '1080P');
    });

    it('normalizes all format filter aliases', () => {
      const aliases: Array<[string | null | undefined, string]> = [
        [null, 'all'],
        ['', 'all'],
        ['ALL', 'all'],
        ['fhd', '1080P'],
        ['uhd', '4K'],
        ['2160p', '4K'],
        ['qhd', '1440P'],
        ['2k', '1440P'],
        ['hd', '720P'],
        ['vertical', '9:16'],
        ['9-16', '9:16'],
        ['quadrado', '1:1'],
        ['square', '1:1'],
        ['standard', '4:3'],
        ['4_3', '4:3'],
        ['triple', 'TRIPLE_ULTRAWIDE'],
        ['48:9', 'TRIPLE_ULTRAWIDE'],
        ['superwide', 'SUPER_ULTRAWIDE'],
        ['32:9', 'SUPER_ULTRAWIDE'],
        ['21:9', 'ULTRAWIDE'],
        ['corrupted', 'CORRUPTED'],
        ['unknown-filter', 'all'],
      ];
      for (const [input, expected] of aliases) {
        assert.equal(normalizeFormatFilter(input), expected, `normalizeFormatFilter(${String(input)})`);
      }
    });
  });

  describe('2. videoClassifier.ts — classifyVideoMetadata', () => {
    it('extracts tokens, diacritics, events, colors, visuals, technical tokens, and -WORSHIPWIDE', () => {
      const res = classifyVideoMetadata('4K-Páscoa-Neon-Waves-Blue-WORSHIPWIDE_1.mov');
      assert.equal(res.extensao, 'mov');
      assert.equal(res.isRegexValid, true);
      assert.ok(res.tagsClassificadas.tecnico.includes('4K'));
      assert.ok(res.tagsClassificadas.evento.includes('Páscoa'));
      assert.ok(res.tagsClassificadas.visual.includes('Neon'));
      assert.ok(res.tagsClassificadas.visual.includes('Waves'));
      assert.ok(res.tagsClassificadas.visual.includes('Blue'));
      assert.equal(res.nomePrincipal, 'Páscoa');
      assert.equal(res.categoriaAgrupamento, 'Páscoa');
    });

    it('works cleanly without -WORSHIPWIDE suffix and skips stopwords/numbers', () => {
      const res = classifyVideoMetadata('1080p-Grace-of-Gold-Particles-02.mp4');
      assert.equal(res.isRegexValid, false);
      assert.equal(res.extensao, 'mp4');
      assert.deepEqual(res.tagsClassificadas.projeto, ['Grace']);
      assert.ok(res.tagsClassificadas.visual.includes('Gold'));
      assert.ok(res.tagsClassificadas.visual.includes('Particles'));
      assert.equal(res.nomePrincipal, 'Grace');
      assert.equal(res.categoriaAgrupamento, 'Grace — Particles');
      assert.equal(res.prefixo, 'Grace');
      assert.equal(res.sufixo, 'Gold-Particles');
    });
  });

  describe('3. ml/preprocess.ts', () => {
    it('parses resolution strings and detects format mismatches', () => {
      assert.deepEqual(parseResolution('3840x2160'), { width: 3840, height: 2160 });
      assert.deepEqual(parseResolution('1920 × 1080'), { width: 1920, height: 1080 });
      assert.deepEqual(parseResolution('invalid'), { width: 0, height: 0 });

      const mismatchTriple = detectNameFormatMismatch('TRIPLE_Loop.mp4', 'Normal 16:9', '1080p', 1920, 1080);
      assert.equal(mismatchTriple.diverged, true);
      assert.equal(mismatchTriple.claimed_format, 'Triple Ultrawide');

      const mismatch4k = detectNameFormatMismatch('4K-Worship-Bg.mp4', 'Normal 16:9', '1080p', 1920, 1080);
      assert.equal(mismatch4k.diverged, true);
      assert.equal(mismatch4k.claimed_format, 'Normal 16:9 (4K)');

      const truth = classifyTechnicalTruth('4K-Worship-Bg.mp4', 1920, 1080, 1.78);
      assert.equal(truth.status, 'valid');
      assert.equal(truth.format, 'Normal 16:9');
      assert.equal(truth.quality, '1080p');
      assert.equal(truth.mismatch.diverged, true);

      const corrupted = classifyTechnicalTruth('Corrupt.mp4', 0, 0, null);
      assert.equal(corrupted.status, 'corrupted');
      assert.equal(corrupted.format, 'Corrupted');
    });

    it('normalizes video names, fixes typos, strips colors/formats into theme_stem', () => {
      const n1 = normalizeVideoName('4K_Coutdown_Amber_Bege-WORSHIPWIDE.mp4');
      assert.equal(n1.clean_name, 'Countdown Amber Beige');
      assert.equal(n1.theme_stem, 'countdown');

      const n2 = normalizeVideoName('ULTRAWIDE-Brushstrokes-Bars-Navy-Blue-WORSHIPWIDE.mp4');
      assert.equal(n2.clean_name, 'Brushstrokes Bars Navy Blue');
      assert.equal(n2.theme_stem, 'brushstrokes bars');

      const inv = preprocessInventory([
        { name: '4K-Paiting-Tera.mp4', resolution: '3840x2160', aspect_ratio: 1.78, type: 'video/mp4' },
      ]);
      assert.equal(inv[0].clean_name, 'Painting Terra');
      assert.equal(inv[0].quality, '4K');
    });
  });

  describe('4. ml/layerA_clustering.ts, layerB_classifier.ts, layerC_search.ts', () => {
    it('fits hierarchical families and predicts families from persisted model', () => {
      const raw = [
        { name: '4K-Brushstrokes-Bars-Blue.mp4', resolution: '3840x2160', aspect_ratio: 1.78, type: 'video/mp4' },
        { name: '1080p-Brushstrokes-Bars-Orange.mp4', resolution: '1920x1080', aspect_ratio: 1.78, type: 'video/mp4' },
        { name: '4K-Neon-Tunnel-Red.mp4', resolution: '3840x2160', aspect_ratio: 1.78, type: 'video/mp4' },
        { name: '1080p-Neon-Tunnel-Green.mp4', resolution: '1920x1080', aspect_ratio: 1.78, type: 'video/mp4' },
        { name: '4K-Countdown-5min-Gold.mp4', resolution: '3840x2160', aspect_ratio: 1.78, type: 'video/mp4' },
      ];
      const prep = preprocessInventory(raw);
      const { assignments, model } = fitHierarchicalFamilies(prep);

      assert.equal(assignments.size, raw.length);
      const famBrush = assignments.get('4K-Brushstrokes-Bars-Blue.mp4')!.family;
      assert.equal(assignments.get('1080p-Brushstrokes-Bars-Orange.mp4')!.family, famBrush);

      const predicted = predictFamilyFromModel('brushstrokes bars', model);
      assert.equal(predicted.family, famBrush);
      assert.ok(predicted.similarity > 0.5);

      const unknown = predictFamilyFromModel('zzzz-completely-unseen-xyz', model);
      assert.equal(unknown.family, 'Outros');
    });

    it('trains OnlineSGDClassifier, serializes/deserializes via JSON, and learns via partialFit', () => {
      const clf = new OnlineSGDClassifier(FUNCTIONAL_CATEGORIES, 0.3, 1e-4);
      clf.fit(
        [
          { text: 'countdown 5min timer', label: 'Contadores (Countdowns)' },
          { text: 'contador 3min inicio', label: 'Contadores (Countdowns)' },
          { text: 'transicao stinger wipe', label: 'Transições' },
          { text: 'transition blur wipe', label: 'Transições' },
          { text: 'santa ceia pao vinho', label: 'Assets / Telas de Culto e Abertura' },
          { text: 'welcome bem vindo culto', label: 'Assets / Telas de Culto e Abertura' },
          { text: 'brushstrokes bars abstract loop', label: 'Backgrounds / Loops Visuais' },
          { text: 'neon tunnel waves motion', label: 'Backgrounds / Loops Visuais' },
        ],
        8,
      );

      const pred1 = clf.predict('countdown 10min timer');
      assert.equal(pred1.label, 'Contadores (Countdowns)');

      const restored = OnlineSGDClassifier.fromJSON(JSON.parse(JSON.stringify(clf.toJSON())));
      const pred2 = restored.predict('countdown 10min timer');
      assert.equal(pred2.label, 'Contadores (Countdowns)');
      assert.equal(restored.stepCount, clf.stepCount);

      restored.partialFit([{ text: 'meu novo asset especial', label: 'Transições' }], 5);
      assert.ok(restored.stepCount > clf.stepCount);
      assert.equal(restored.predict('meu novo asset especial').label, 'Transições');
    });

    it('extracts compound/simple colors, modifiers, language, fuzzy ratios, and functional categories', () => {
      const { colors, modifiers } = extractColorsAndModifiers('Navy Blue Neon Filled Arc 50%');
      assert.ok(colors.includes('Navy-Blue'));
      assert.ok(!colors.includes('Blue')); // compound color replaced before simple color check
      assert.ok(modifiers.includes('Neon'));
      assert.ok(modifiers.includes('Filled'));
      assert.ok(modifiers.includes('Arc'));
      assert.ok(modifiers.includes('50%'));

      assert.equal(detectLanguage('Bem-Vindo_PRT.mp4', 'Bem Vindo'), 'PT-BR');
      assert.equal(detectLanguage('Brushstrokes-Blue.mp4', 'Brushstrokes Blue'), 'EN / Universal');
      assert.equal(bootstrapFunctionalCategory('Coutdown-5min.mp4', 'Countdown 5min'), 'Contadores (Countdowns)');
      assert.equal(bootstrapFunctionalCategory('Stinger-Transicao.mp4', 'Stinger Transicao'), 'Transições');
      assert.ok(fuzzyRatio('transicao', 'transicao') === 100);
    });

    it('executes HybridSearchEngine with BM25, bilingual PT/EN synonyms, and facet filters', () => {
      const engine = new HybridSearchEngine([
        {
          id: 'v1',
          raw_name: '4K-Golden-Cross-Worship.mp4',
          clean_name: 'Golden Cross Worship',
          theme_stem: 'cross worship',
          status: 'valid',
          resolution: '3840x2160',
          width: 3840,
          height: 2160,
          aspect_ratio: 1.78,
          format: 'Normal 16:9',
          quality: '4K',
          family: 'Cross-Worship',
          subfamily: 'Principal',
          functional_category: 'Assets / Telas de Culto e Abertura',
          category_confidence: 0.95,
          colors: ['Gold'],
          modifiers: [],
          language: 'EN / Universal',
          name_format_mismatch: false,
          mismatch_reason: null,
        },
        {
          id: 'v2',
          raw_name: 'Corrupt-Video.mp4',
          clean_name: 'Corrupt Video',
          theme_stem: 'corrupt video',
          status: 'corrupted',
          resolution: '0x0',
          width: 0,
          height: 0,
          aspect_ratio: null,
          format: 'Corrupted',
          quality: 'Unknown',
          family: 'Outros',
          subfamily: 'Principal',
          functional_category: 'Backgrounds / Loops Visuais',
          category_confidence: 0.5,
          colors: [],
          modifiers: [],
          language: 'EN / Universal',
          name_format_mismatch: false,
          mismatch_reason: null,
        },
      ]);

      // Search in Portuguese for English item ("dourado cruz" -> gold + cross)
      const ptRes = engine.search('dourado cruz');
      assert.equal(ptRes.total, 1);
      assert.equal(ptRes.items[0].id, 'v1');
      assert.ok(ptRes.expanded_terms.includes('gold'));
      assert.ok(ptRes.expanded_terms.includes('cross'));

      // Default status excludes corrupted
      const allValid = engine.search('');
      assert.equal(allValid.total, 1);

      // status: 'all' includes corrupted
      const allWithCorrupt = engine.search('', { status: 'all' });
      assert.equal(allWithCorrupt.total, 2);
    });
  });

  describe('5. catalogService.ts — buildFtsQuery', () => {
    it('sanitizes FTS5 syntax, quotes, special chars, and logical operators', () => {
      assert.equal(buildFtsQuery('   '), null);
      assert.equal(buildFtsQuery('AND OR NOT NEAR'), null);
      assert.equal(buildFtsQuery('***"()^:{}[]\\/+-'), null);

      const q1 = buildFtsQuery('Páscoa "AND" *Cruz*');
      assert.ok(q1);
      assert.ok(!q1.includes('Pascoa*')); // wrapped safely in quotes and expanded
      assert.ok(q1.includes('"pascoa"*'));
      assert.ok(q1.includes('"easter"*'));
      assert.ok(q1.includes('"cruz"*'));
      assert.ok(q1.includes('"cross"*'));
      assert.ok(!q1.includes('"and"*'));
    });
  });

  describe('6. mappers.ts & enterpriseSchema.ts', () => {
    it('maps SQLite row via mapVideo and formats bytes/durations', () => {
      assert.equal(formatBytes(0), '0 B');
      assert.equal(formatBytes(1536), '1.5 KB');
      assert.equal(formatBytes(1048576), '1.0 MB');
      assert.equal(formatDuration(0), '00:00');
      assert.equal(formatDuration(65), '01:05');
      assert.equal(formatDuration(3665), '1:01:05');

      const mapped = mapVideo({
        id: 'vid-1',
        name: 'Test.mp4',
        mime_type: 'video/mp4',
        size_bytes: 2048,
        width: 1920,
        height: 1080,
        duration_seconds: 125,
        is_1080p: 1,
        tags_extraidas: '["Neon","Blue"]',
        colors_json: '["Blue"]',
        modifiers_json: 'not-valid-json',
        media_status: 'valid',
        name_format_mismatch: 1,
      });

      assert.equal(mapped.id, 'vid-1');
      assert.equal(mapped.sizeFormatted, '2.0 KB');
      assert.equal(mapped.durationFormatted, '02:05');
      assert.equal(mapped.is1080p, true);
      assert.deepEqual(mapped.tagsExtraidas, ['Neon', 'Blue']);
      assert.deepEqual(mapped.colors, ['Blue']);
      assert.equal(mapped.modifiers, undefined);
      assert.equal(mapped.nameFormatMismatch, true);
    });

    it('computes duplicate signature matching SQL expression', () => {
      assert.equal(computeDupSignatureJs('Loop 4K.mp4', 30.4, null), 'loop.mp4|30');
      assert.equal(computeDupSignatureJs('Loop 1080p.mp4', 29.6, ''), 'loop.mp4|30');
      assert.equal(computeDupSignatureJs('Loop.mp4', 30, 'abc123md5'), 'abc123md5');
    });
  });

  describe('7. frontend/services/tags.ts & studioConfig.ts', () => {
    it('cleans video titles cleanly', () => {
      assert.equal(cleanVideoTitle('4K-Grace_Loop-WORSHIPWIDE_2.mp4'), 'Grace Loop');
      assert.equal(cleanVideoTitle('SUPER_ULTRAWIDE-Neon-1080P-Waves.mov'), 'Neon Waves');
      assert.equal(cleanVideoTitle('   '), '   ');
    });

    it('compares studio configs and generates CSS filter / object-fit / timecode', () => {
      const a = { ...DEFAULT_STUDIO_CONFIG };
      const b = { ...DEFAULT_STUDIO_CONFIG };
      assert.equal(areConfigsEqual(a, b), true);
      b.brightness = 120;
      assert.equal(areConfigsEqual(a, b), false);

      assert.equal(configToCssFilter(DEFAULT_STUDIO_CONFIG), 'none');
      const custom = {
        ...DEFAULT_STUDIO_CONFIG,
        brightness: 110,
        contrast: 95,
        saturation: 120,
        hueRotate: 45,
        blur: 2,
        sepia: 10,
        fillMode: 'cover' as const,
        alignX: 'right' as const,
        alignY: 'top' as const,
      };
      assert.equal(
        configToCssFilter(custom),
        'brightness(110%) contrast(95%) saturate(120%) hue-rotate(45deg) blur(2px) sepia(10%)',
      );
      assert.deepEqual(configToObjectFit(custom), {
        objectFit: 'cover',
        objectPosition: '100% 0%',
      });

      assert.equal(formatTimecode(-5), '00:00');
      assert.equal(formatTimecode(95), '01:35');
      assert.equal(formatTimecode(3661), '01:01:01');
      assert.equal(stripDiacritics('Páscoa Ção'), 'Pascoa Cao');
    });
  });
});
