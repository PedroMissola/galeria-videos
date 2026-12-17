import { db } from '../database/db.js';
import { logger } from '../utils/logger.js';
import { jobOrchestrator } from '../runtime/jobOrchestrator.js';
import { runCorpusEnhancement, type CorpusEnhancementResult } from './videoClassifier.js';

let nextRunTimer: NodeJS.Timeout | null = null;
let nextScheduledDate: Date | null = null;

/**
 * Calcula a próxima data e hora para as 00:00:00 (meia-noite) no horário local
 */
export function getNextMidnightDate(): Date {
  const now = new Date();
  const next = new Date(now);
  next.setHours(24, 0, 0, 0); // Próxima 00:00:00 do relógio local
  return next;
}

/**
 * Formata duração em milissegundos para leitura humana amigável
 */
function formatRemainingTime(ms: number): string {
  if (ms <= 0) return 'agora';
  const totalSeconds = Math.floor(ms / 1000);
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;

  if (hours > 0) {
    return `${hours}h ${minutes}m`;
  }
  if (minutes > 0) {
    return `${minutes}m ${seconds}s`;
  }
  return `${seconds}s`;
}

/**
 * Obtém o status operacional completo do agendador
 */
export function getPipelineSchedulerStatus() {
  const now = Date.now();
  const nextTimestamp = nextScheduledDate ? nextScheduledDate.getTime() : null;
  const timeRemainingMs = nextTimestamp ? Math.max(0, nextTimestamp - now) : 0;

  // Obter última execução do SQLite
  const lastRunRow = db.prepare(`
    SELECT * FROM pipeline_scheduler_runs
    ORDER BY started_at DESC
    LIMIT 1
  `).get() as any;

  // Obter histórico recente das últimas 5 execuções
  const historyRows = db.prepare(`
    SELECT * FROM pipeline_scheduler_runs
    ORDER BY started_at DESC
    LIMIT 5
  `).all() as any[];

  const activeRow = db
    .prepare(
      `SELECT COUNT(*) AS c FROM background_jobs
       WHERE type = 'semantic-classify' AND status = 'running'`,
    )
    .get() as { c: number } | undefined;

  let parsedSummary: any = null;
  if (lastRunRow?.summary_json) {
    try {
      parsedSummary = JSON.parse(lastRunRow.summary_json);
    } catch {
      parsedSummary = null;
    }
  }

  return {
    isActive: nextRunTimer !== null,
    isJobRunning: (activeRow?.c ?? 0) > 0,
    scheduledCron: '00:00 (todas as noites)',
    nextScheduledRun: nextScheduledDate ? nextScheduledDate.toISOString() : null,
    timeUntilNextRunMs: timeRemainingMs,
    timeUntilNextRunFormatted: formatRemainingTime(timeRemainingMs),
    lastRun: lastRunRow
      ? {
          id: lastRunRow.id,
          startedAt: lastRunRow.started_at,
          startedAtIso: new Date(lastRunRow.started_at * 1000).toISOString(),
          finishedAt: lastRunRow.finished_at,
          status: lastRunRow.status,
          triggerType: lastRunRow.trigger_type,
          videosProcessed: lastRunRow.videos_processed,
          clustersCount: lastRunRow.clusters_count,
          topNamesCount: lastRunRow.top_names_count,
          durationMs: lastRunRow.duration_ms,
          summary: parsedSummary,
        }
      : null,
    recentHistory: historyRows.map((h) => ({
      id: h.id,
      startedAtIso: new Date(h.started_at * 1000).toISOString(),
      status: h.status,
      triggerType: h.trigger_type,
      videosProcessed: h.videos_processed,
      clustersCount: h.clusters_count,
      durationMs: h.duration_ms,
    })),
  };
}

/**
 * Enfileira a reclassificação semântica no pool CPU do JobOrchestrator
 */
export async function triggerManualPipelineEnhancement(userId?: string) {
  const users = userId
    ? [{ user_id: userId }]
    : (db.prepare('SELECT DISTINCT user_id FROM videos').all() as Array<{ user_id: string }>);

  const jobs = users.map((u) =>
    jobOrchestrator.enqueue({
      userId: u.user_id,
      type: 'semantic-classify',
      priority: 100,
    }),
  );

  return { queued: jobs.length, jobs };
}

/**
 * Função interna que executa o job agendado da meia-noite e agenda a próxima noite
 */
function handleMidnightExecution() {
  try {
    const users = db
      .prepare(
        `SELECT DISTINCT v.user_id
         FROM videos v
         LEFT JOIN catalog_meta cm ON cm.user_id = v.user_id
         WHERE COALESCE(cm.dirty_classify_count, 0) > 0`,
      )
      .all() as Array<{ user_id: string }>;

    for (const u of users) {
      jobOrchestrator.enqueue({
        userId: u.user_id,
        type: 'semantic-classify',
        priority: 30,
      });
    }
    logger.info('Midnight opportunity check queued dirty semantic classifications', {
      usersQueued: users.length,
    });
  } catch (err) {
    logger.error('Erro na execução noturna do pipeline:', { error: String(err) });
  } finally {
    scheduleNextMidnight();
  }
}

/**
 * Arma o timer para a próxima meia-noite (00:00:00)
 */
function scheduleNextMidnight() {
  if (nextRunTimer) {
    clearTimeout(nextRunTimer);
    nextRunTimer = null;
  }

  const nextDate = getNextMidnightDate();
  nextScheduledDate = nextDate;

  const delayMs = Math.max(1000, nextDate.getTime() - Date.now());

  logger.info('Scheduler agendado: próxima execução do pipeline às 00:00', {
    nextRunIso: nextDate.toISOString(),
    tempoRestante: formatRemainingTime(delayMs),
  });

  nextRunTimer = setTimeout(() => {
    handleMidnightExecution();
  }, delayMs);

  // Evita que o timer impeça encerramento se necessário
  if (nextRunTimer.unref) {
    nextRunTimer.unref();
  }
}

/**
 * Inicia o Agendador Noturno do Pipeline no servidor
 */
export function startPipelineScheduler() {
  logger.info('Iniciando Pipeline Scheduler Automático (delegado ao JobOrchestrator)');
  scheduleNextMidnight();
}

/**
 * Encerra o agendador de forma graciosa durante o shutdown do servidor
 */
export function stopPipelineScheduler() {
  if (nextRunTimer) {
    clearTimeout(nextRunTimer);
    nextRunTimer = null;
    logger.info('Pipeline Scheduler pausado com sucesso');
  }
}
