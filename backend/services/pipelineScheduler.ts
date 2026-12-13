import { db } from '../database/db.js';
import { logger } from '../utils/logger.js';
import { runCorpusEnhancement, type CorpusEnhancementResult } from './videoClassifier.js';

let nextRunTimer: NodeJS.Timeout | null = null;
let nextScheduledDate: Date | null = null;
let isJobRunning = false;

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

  return {
    isActive: nextRunTimer !== null,
    isJobRunning,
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
          summary: lastRunRow.summary_json ? JSON.parse(lastRunRow.summary_json) : null,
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
 * Executa o aprimoramento imediatamente e de forma segura
 */
export async function triggerManualPipelineEnhancement(): Promise<CorpusEnhancementResult> {
  if (isJobRunning) {
    throw new Error('Uma execução do pipeline já está em andamento no momento.');
  }

  isJobRunning = true;
  try {
    const result = runCorpusEnhancement('MANUAL');
    return result;
  } finally {
    isJobRunning = false;
  }
}

/**
 * Função interna que executa o job agendado da meia-noite e agenda a próxima noite
 */
function handleMidnightExecution() {
  if (isJobRunning) {
    logger.warn('Scheduler meia-noite disparou, mas outro job já estava rodando. Pulando ciclo.');
    scheduleNextMidnight();
    return;
  }

  isJobRunning = true;
  logger.info('Disparando execução noturna agendada das 00:00 (Aprimoramento Global)');

  try {
    runCorpusEnhancement('SCHEDULED_MIDNIGHT');
    logger.info('Execução noturna das 00:00 finalizada com sucesso');
  } catch (err) {
    logger.error('Erro na execução noturna do pipeline:', { error: String(err) });
  } finally {
    isJobRunning = false;
    // Reagenda para a próxima meia-noite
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
  logger.info('Iniciando Pipeline Scheduler Automático (Noturno 00:00)');

  // Verifica se nunca rodou ou se última execução foi há mais de 24h
  try {
    const lastRun = db.prepare(`
      SELECT started_at, status FROM pipeline_scheduler_runs
      WHERE status = 'SUCCESS'
      ORDER BY started_at DESC
      LIMIT 1
    `).get() as { started_at: number; status: string } | undefined;

    const oneDayAgo = Math.floor(Date.now() / 1000) - 86400;

    if (!lastRun || lastRun.started_at < oneDayAgo) {
      logger.info('Nenhuma execução recente nas últimas 24h. Executando aprimoramento inicial não-bloqueante...');
      setTimeout(() => {
        if (!isJobRunning) {
          isJobRunning = true;
          try {
            runCorpusEnhancement('INITIAL');
          } catch (err) {
            logger.warn('Aprimoramento inicial do pipeline falhou:', { err: String(err) });
          } finally {
            isJobRunning = false;
          }
        }
      }, 3000);
    }
  } catch (err) {
    logger.warn('Erro ao checar última execução do scheduler:', { err: String(err) });
  }

  // Arma o agendamento contínuo para as 00:00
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
