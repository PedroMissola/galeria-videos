#!/usr/bin/env node
/**
 * Teste de estresse de streaming do videohub.
 *
 * Abre N conexoes simultaneas no endpoint /api/media/:id/stream (o mesmo que o
 * player usa) e mede a banda agregada que o app entrega, o tempo ate o primeiro
 * byte e os erros de cada stream.
 *
 * Uso (da sua maquina, com Node 18+):
 *   node scripts/stress-test.mjs \
 *     --video <ID_DO_VIDEO> \
 *     --cookie "better-auth.session_token=..." \
 *     --streams 10 --seconds 60 --target-mbps 25
 *
 * O cookie de sessao sai do DevTools do navegador (Network > qualquer request
 * para /api/media > Request Headers > Cookie), logado na sua conta.
 *
 * --target-mbps e o bitrate de cada stream: 25 Mbps e um 4K H.264 tipico.
 * O teste passa se a banda agregada chegar a streams x target-mbps.
 */

const args = new Map();
for (let i = 2; i < process.argv.length; i++) {
  const a = process.argv[i];
  if (!a.startsWith('--')) continue;
  const key = a.slice(2);
  const next = process.argv[i + 1];
  if (next && !next.startsWith('--')) {
    args.set(key, next);
    i++;
  } else {
    args.set(key, 'true');
  }
}

const BASE = (args.get('url') || 'https://galeria-fundos.squareweb.app').replace(/\/+$/, '');
const COOKIE = args.get('cookie') || process.env.VIDEOHUB_COOKIE || '';
const VIDEO = args.get('video') || '';
const STREAMS = Number(args.get('streams') || 10);
const SECONDS = Number(args.get('seconds') || 60);
const CHUNK = Math.max(1, Number(args.get('chunk-mb') || 8)) * 1024 * 1024;
const TARGET_MBPS = Number(args.get('target-mbps') || 25);

if (!COOKIE || !VIDEO) {
  console.error('Faltam --video e --cookie (ou a variavel VIDEOHUB_COOKIE).');
  process.exit(1);
}

const url = `${BASE}/api/media/${encodeURIComponent(VIDEO)}/stream`;

async function runStream(index, deadline, stats) {
  let offset = 0;
  let firstByteAt = 0;
  const startedAt = Date.now();

  while (Date.now() < deadline) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 30000);

    try {
      const res = await fetch(url, {
        headers: {
          Cookie: COOKIE,
          Range: `bytes=${offset}-${offset + CHUNK - 1}`,
        },
        signal: controller.signal,
      });

      if (res.status !== 200 && res.status !== 206) {
        stats.errors.push(`HTTP ${res.status}`);
        await res.body?.cancel().catch(() => {});
        break;
      }

      const contentRange = res.headers.get('content-range');
      const total = contentRange ? Number(contentRange.split('/')[1]) : 0;

      for await (const chunk of res.body) {
        if (Date.now() >= deadline) break;
        if (!firstByteAt) firstByteAt = Date.now();
        stats.bytes += chunk.length;
        offset += chunk.length;
      }

      // Fim do arquivo: volta ao inicio (o player faz loop).
      if (total && offset >= total) offset = 0;
    } catch (err) {
      if (Date.now() >= deadline) break;
      stats.errors.push(err?.name === 'AbortError' ? 'timeout de 30s sem dados' : String(err?.message || err));
      break;
    } finally {
      clearTimeout(timer);
    }
  }

  stats.ttfbMs = firstByteAt ? firstByteAt - startedAt : null;
}

const stats = Array.from({ length: STREAMS }, () => ({ bytes: 0, errors: [], ttfbMs: null }));
const startedAt = Date.now();
const deadline = startedAt + SECONDS * 1000;

console.log(`Testando ${STREAMS} streams simultaneos por ${SECONDS}s em ${url}`);
await Promise.all(stats.map((s, i) => runStream(i, deadline, s)));

const elapsed = (Date.now() - startedAt) / 1000;
const totalBytes = stats.reduce((acc, s) => acc + s.bytes, 0);
const aggregateMbps = (totalBytes * 8) / elapsed / 1e6;
const neededMbps = STREAMS * TARGET_MBPS;

console.log('');
console.log('stream  MB       Mbps    TTFB(ms)  erros');
stats.forEach((s, i) => {
  const mbps = (s.bytes * 8) / elapsed / 1e6;
  console.log(
    `${String(i + 1).padStart(6)}  ${(s.bytes / 1024 / 1024).toFixed(1).padStart(7)}  ` +
      `${mbps.toFixed(1).padStart(6)}  ${String(s.ttfbMs ?? '-').padStart(8)}  ${s.errors.join('; ') || '-'}`,
  );
});

console.log('');
console.log(`Banda agregada: ${aggregateMbps.toFixed(1)} Mbps em ${elapsed.toFixed(1)}s`);
console.log(`Necessario para ${STREAMS} x ${TARGET_MBPS} Mbps: ${neededMbps} Mbps`);
console.log(
  aggregateMbps >= neededMbps * 0.95
    ? 'RESULTADO: passou, a banda entregue cobre os streams pedidos.'
    : `RESULTADO: nao cobriu (${((aggregateMbps / neededMbps) * 100).toFixed(0)}% do necessario).`,
);
