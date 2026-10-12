import { db, migrate } from '../server/db.js';
import {
  tokenizeFilename,
  parseWithRegex,
  processSingleVideo,
  runPipelineForUser,
} from '../server/services/videoPipeline.js';

console.log('='.repeat(80));
console.log(' PIPELINE DE PROCESSAMENTO DE VÍDEOS — METADADOS & TAGS INTELIGENTES');
console.log('='.repeat(80));

// Garante que a migração do banco foi executada
migrate();

// 1. DEMONSTRAÇÃO DOS EXEMPLOS ESPECÍFICOS DO USUÁRIO
console.log('\n--- [DEMONSTRAÇÃO DE EXEMPLOS ESPECÍFICOS] ---');

const testCases = [
  'JESUS-Moss-4K-Easter-Páscoa-WORSHIPWIDE',
  '1080P-Glass-Vertical-Lines-Blue-WORSHIPWIDE',
  'ELE-VIVE-Moss-SUPER_ULTRAWIDE-Easter-Páscoa-WORSHIPWIDE.mp4',
  'TRIPLE_ULTRAWIDE-Brushstrokes-Bars-Orange-WORSHIPWIDE.mp4',
  '4K-Colorful-Smoke-Arches-Down-Purple-WORSHIPWIDE.mp4',
];

for (const tc of testCases) {
  console.log(`\nArquivo: "${tc}"`);

  // Fase 1: Split
  const split = tokenizeFilename(tc);
  console.log('  [Fase 1 - Split]:', JSON.stringify(split.cleanTokens));

  // Fase 2: Regex
  const regex = parseWithRegex(tc);
  console.log('  [Fase 2 - Regex]:', {
    valido: regex.isRegexValid,
    prefixo: regex.prefixo,
    resolucao: regex.resolucao,
    sufixo: regex.sufixo,
    extensao: regex.extensao,
  });

  // Fase 3 & 4: NLP e Entidades Consolidadas
  const processed = processSingleVideo(tc);
  console.log('  [Fase 3 - NLP]:');
  console.log('    -> Nome Principal:       ', processed.nomePrincipal);
  console.log('    -> Tags Classificadas:   ', processed.tagsClassificadas);
  console.log('    -> Categoria Agrupamento:', processed.categoriaAgrupamento);
  console.log('  [Fase 4 - Entidades DB]:', {
    Nome_Principal: processed.nomePrincipal,
    Formato_Resolucao: processed.formatoResolucao,
    Tags_Extraidas: processed.tagsExtraidas,
    Categoria_Agrupamento: processed.categoriaAgrupamento,
    Extensao: processed.extensao,
  });
}

// 2. PROCESSAMENTO REAL DE TODOS OS VÍDEOS NO BANCO DE DADOS
console.log('\n' + '='.repeat(80));
console.log(' EXECUTANDO PIPELINE EM TODOS OS VÍDEOS DO BANCO DE DADOS...');
console.log('='.repeat(80));

const users = db.prepare('SELECT DISTINCT user_id FROM videos').all() as Array<{ user_id: string }>;

if (users.length === 0) {
  console.log('Nenhum usuário com vídeos encontrado no banco de dados.');
} else {
  for (const { user_id } of users) {
    console.log(`\nProcessando para o usuário: ${user_id}`);
    const result = runPipelineForUser(user_id);

    console.log(`\nRESULTADOS DO PIPELINE:`);
    console.log(`- Total de vídeos processados:          ${result.total}`);
    console.log(`- Válidos pela Regex Canônica:          ${result.validRegex} (${((result.validRegex / result.total) * 100).toFixed(1)}%)`);
    console.log(`- Processados via Fallback resiliente:   ${result.invalidRegex}`);
    console.log(`- Total de Clusters (Agrupamentos):     ${result.clustersCount}`);

    // Consultar agrupamentos mais populares no banco
    const topClusters = db.prepare(`
      SELECT categoria_agrupamento, COUNT(*) as qtd
      FROM video_pipeline_metadata
      WHERE user_id = ?
      GROUP BY categoria_agrupamento
      ORDER BY qtd DESC
      LIMIT 10
    `).all(user_id) as Array<{ categoria_agrupamento: string; qtd: number }>;

    console.log('\nTop 10 Categorias de Agrupamento Criadas:');
    for (const c of topClusters) {
      console.log(`  * ${c.categoria_agrupamento.padEnd(40)} : ${c.qtd} vídeos`);
    }

    // Consultar resoluções extraídas
    const resolutions = db.prepare(`
      SELECT formato_resolucao, COUNT(*) as qtd
      FROM video_pipeline_metadata
      WHERE user_id = ?
      GROUP BY formato_resolucao
      ORDER BY qtd DESC
    `).all(user_id) as Array<{ formato_resolucao: string; qtd: number }>;

    console.log('\nDistribuição de Resoluções Extraídas:');
    for (const r of resolutions) {
      console.log(`  * ${r.formato_resolucao.padEnd(20)} : ${r.qtd} vídeos`);
    }

    // Consultar projetos mais frequentes
    const topProjects = db.prepare(`
      SELECT nome_principal, COUNT(*) as qtd
      FROM video_pipeline_metadata
      WHERE user_id = ?
      GROUP BY nome_principal
      ORDER BY qtd DESC
      LIMIT 10
    `).all(user_id) as Array<{ nome_principal: string; qtd: number }>;

    console.log('\nTop 10 Nomes Principais (Projetos / Coleções) Identificados:');
    for (const p of topProjects) {
      console.log(`  * ${p.nome_principal.padEnd(30)} : ${p.qtd} vídeos`);
    }
  }
}

console.log('\n' + '='.repeat(80));
console.log(' PIPELINE CONCLUÍDO COM SUCESSO!');
console.log('='.repeat(80));
