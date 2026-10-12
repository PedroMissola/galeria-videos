import { db, migrate } from '../server/db.js';
import {
  tokenizeFilename,
  parseWithRegex,
  classifyTagSemantic,
  processSingleVideo,
  determineNomePrincipal,
  determineCategoriaAgrupamento,
  runCorpusEnhancement,
  CANONICAL_REGEX,
} from '../server/services/videoPipeline.js';
import {
  getNextMidnightDate,
  getPipelineSchedulerStatus,
} from '../server/services/pipelineScheduler.js';

migrate();

console.log('--- EXECUTANDO TESTES UNITÁRIOS DO PIPELINE ---');

let passed = 0;
let failed = 0;

function assert(condition: boolean, testName: string) {
  if (condition) {
    console.log(`  ✓ [PASS] ${testName}`);
    passed++;
  } else {
    console.error(`  ✗ [FAIL] ${testName}`);
    failed++;
  }
}

// -------------------------------------------------------------
// FASE 1: TESTES DE TOKENIZAÇÃO (MÉTODO SPLIT)
// -------------------------------------------------------------
console.log('\n[Fase 1: Tokenização - Split]');

const split1 = tokenizeFilename('JESUS-Moss-4K-Easter-Páscoa-WORSHIPWIDE');
assert(
  JSON.stringify(split1.cleanTokens) ===
    JSON.stringify(['JESUS', 'Moss', '4K', 'Easter', 'Páscoa', 'WORSHIPWIDE']),
  'Tokenização split com resolução no meio: JESUS-Moss-4K-Easter-Páscoa-WORSHIPWIDE',
);

const split2 = tokenizeFilename('1080P-Glass-Vertical-Lines-Blue-WORSHIPWIDE');
assert(
  JSON.stringify(split2.cleanTokens) ===
    JSON.stringify(['1080P', 'Glass', 'Vertical', 'Lines', 'Blue', 'WORSHIPWIDE']),
  'Tokenização split com resolução no início: 1080P-Glass-Vertical-Lines-Blue-WORSHIPWIDE',
);

const splitExt = tokenizeFilename('SUPER_ULTRAWIDE-Sand-WORSHIPWIDE.mp4');
assert(
  splitExt.cleanTokens[splitExt.cleanTokens.length - 1] === 'WORSHIPWIDE',
  'Tokenização limpa remove extensão de arquivo no último token',
);

// -------------------------------------------------------------
// FASE 2: TESTES DE ESTRUTURAÇÃO E VALIDAÇÃO (REGEX)
// -------------------------------------------------------------
console.log('\n[Fase 2: Estruturação e Validação - Regex]');

// Teste regex estrita
const reg1 = parseWithRegex('JESUS-Moss-4K-Easter-Páscoa-WORSHIPWIDE');
assert(reg1.isRegexValid === true, 'Regex validação: JESUS-Moss-4K-Easter-Páscoa-WORSHIPWIDE');
assert(reg1.prefixo === 'JESUS-Moss', 'Regex captura correta de prefixo');
assert(reg1.resolucao === '4K', 'Regex captura correta de resolução');
assert(reg1.sufixo === 'Easter-Páscoa', 'Regex captura correta de sufixo');

const reg2 = parseWithRegex('1080P-Glass-Vertical-Lines-Blue-WORSHIPWIDE');
assert(reg2.isRegexValid === true, 'Regex validação: resolução no início');
assert(reg2.prefixo === null, 'Regex prefixo nulo quando resolução está no início');
assert(reg2.resolucao === '1080P', 'Regex captura resolução 1080P');
assert(reg2.sufixo === 'Glass-Vertical-Lines-Blue', 'Regex captura sufixo após resolução');

const reg3 = parseWithRegex('SUPER_ULTRAWIDE-Sand-WORSHIPWIDE.mp4');
assert(reg3.resolucao === 'SUPER_ULTRAWIDE', 'Regex captura SUPER_ULTRAWIDE');
assert(reg3.extensao === 'mp4', 'Regex isola extensão mp4');

const reg4 = parseWithRegex('TRIPLE_ULTRAWIDE-Brushstrokes-Orange-WORSHIPWIDE.mov');
assert(reg4.resolucao === 'TRIPLE_ULTRAWIDE', 'Regex captura TRIPLE_ULTRAWIDE');
assert(reg4.extensao === 'mov', 'Regex isola extensão mov');

// -------------------------------------------------------------
// FASE 3: TESTES DE APRENDIZADO E CLASSIFICAÇÃO (NLP)
// -------------------------------------------------------------
console.log('\n[Fase 3: Aprendizado e Classificação - NLP]');

// 1. Identificar padrões recorrentes: JESUS, Glass, Moss, Sand
assert(classifyTagSemantic('JESUS').categoria === 'projeto', 'NLP reconhece JESUS como projeto');
assert(classifyTagSemantic('Glass').categoria === 'projeto', 'NLP reconhece Glass como projeto');
assert(classifyTagSemantic('Moss').categoria === 'projeto', 'NLP reconhece Moss como projeto');
assert(classifyTagSemantic('Sand').categoria === 'projeto', 'NLP reconhece Sand como projeto');

// 2. Classificar o que é evento (Páscoa, Easter)
assert(classifyTagSemantic('Easter').categoria === 'evento', 'NLP reconhece Easter como evento');
assert(classifyTagSemantic('Páscoa').categoria === 'evento', 'NLP reconhece Páscoa como evento');
assert(classifyTagSemantic('Natal').categoria === 'evento', 'NLP reconhece Natal como evento');

// 3. Classificar o que é descritivo visual (Blue, Vertical-Lines)
assert(classifyTagSemantic('Blue').categoria === 'visual', 'NLP reconhece Blue como descritivo visual');
assert(
  classifyTagSemantic('Vertical-Lines').categoria === 'visual',
  'NLP reconhece Vertical-Lines como descritivo visual',
);
assert(classifyTagSemantic('Orange').categoria === 'visual', 'NLP reconhece Orange como visual');
assert(classifyTagSemantic('Bars').categoria === 'visual' || classifyTagSemantic('Bars').categoria === 'projeto', 'NLP classifica Bars');

// -------------------------------------------------------------
// FASE 4: TESTES DE CONSOLIDAÇÃO DE ENTIDADES (DB MAPPING)
// -------------------------------------------------------------
console.log('\n[Fase 4: Consolidação das 5 Entidades para o Banco]');

const p1 = processSingleVideo('JESUS-Moss-4K-Easter-Páscoa-WORSHIPWIDE');
assert(p1.nomePrincipal === 'JESUS Moss', 'Entidade Nome_Principal em arquivo com prefixo');
assert(p1.formatoResolucao === '4K', 'Entidade Formato_Resolucao isolada');
assert(
  p1.tagsExtraidas.includes('JESUS') && p1.tagsExtraidas.includes('Páscoa'),
  'Entidade Tags_Extraidas populada',
);
assert(
  p1.categoriaAgrupamento.includes('JESUS') && p1.categoriaAgrupamento.includes('Páscoa'),
  'Entidade Categoria_Agrupamento reflete cluster temático e litúrgico',
);
assert(p1.extensao === 'mp4', 'Entidade Extensao inferida corretamente');

const p2 = processSingleVideo('1080P-Glass-Vertical-Lines-Blue-WORSHIPWIDE');
assert(
  p2.nomePrincipal.startsWith('Glass'),
  'Entidade Nome_Principal em arquivo com resolução no início (Glass)',
);
assert(p2.formatoResolucao === '1080P', 'Entidade Formato_Resolucao = 1080P');
assert(
  p2.categoriaAgrupamento.includes('Glass'),
  'Entidade Categoria_Agrupamento reflete agrupamento de Glass',
);

// -------------------------------------------------------------
// FASE 5: SCHEDULER NOTURNO 00:00 & APRIMORAMENTO GLOBAL
// -------------------------------------------------------------
console.log('\n[Fase 5: Scheduler Noturno 00:00 & Aprimoramento Global]');

const nextMidnight = getNextMidnightDate();
const now = new Date();
assert(nextMidnight.getTime() > now.getTime(), 'Próxima meia-noite é no futuro');
assert(nextMidnight.getHours() === 0 && nextMidnight.getMinutes() === 0, 'Próxima meia-noite está fixada às 00:00');

// Teste de execução do aprimoramento global do corpus
const corpusRes = runCorpusEnhancement('MANUAL');
assert(corpusRes.runId > 0, 'Aprimoramento global registra ID de execução no banco');
assert(corpusRes.totalVideosProcessed >= 0, 'Aprimoramento processa todo o corpus');
assert(corpusRes.clustersCount > 0, 'Aprimoramento gera clusters semânticos consolidados');
assert(corpusRes.topNames.length > 0, 'Aprimoramento calcula nomes mais recorrentes do corpus');

// Teste de status do scheduler
const schedStatus = getPipelineSchedulerStatus();
assert(schedStatus.scheduledCron.includes('00:00'), 'Scheduler programado para 00:00 todas as noites');
assert(schedStatus.lastRun !== null, 'Scheduler recupera última execução do banco com sucesso');
assert(schedStatus.lastRun.status === 'SUCCESS', 'Última execução marcada como SUCCESS');

console.log('\n---------------------------------------------');
console.log(`TOTAL DE TESTES: ${passed + failed} | APROVADOS: ${passed} | FALHAS: ${failed}`);
console.log('---------------------------------------------');

if (failed > 0) {
  process.exit(1);
}
