import { Transform } from 'node:stream';

export interface JitterBufferOptions {
  /** Teto de bytes acumulados antes de aplicar backpressure no upstream. */
  capacityBytes: number;
  /** Bytes que precisam chegar antes de liberar o primeiro bloco ao cliente. */
  prebufferBytes: number;
  /** Tempo máximo esperando o pré-buffer antes de liberar o que já chegou. */
  prebufferMaxWaitMs: number;
  /** Tamanho esperado do corpo (Content-Length do Drive), quando conhecido. */
  expectedBytes?: number | null;
}

/**
 * Buffer de jitter com backpressure.
 *
 * Segura os primeiros bytes até completar o pré-buffer (ou estourar o tempo),
 * para absorver oscilações do Google Drive antes de o OBS começar a consumir.
 * Depois de liberado, repassa os blocos com backpressure normal do Transform,
 * e nunca acumula mais que `capacityBytes` em memória.
 */
export function createJitterBuffer(opts: JitterBufferOptions): Transform {
  const capacityBytes = Math.max(64 * 1024, opts.capacityBytes);
  const prebufferBytes = Math.max(0, Math.min(opts.prebufferBytes, capacityBytes));
  const prebufferMaxWaitMs = Math.max(0, opts.prebufferMaxWaitMs);
  const expected = opts.expectedBytes ?? null;
  // Range pequeno (probe do player, seek curto) não vale a pena segurar
  const usePrebuffer = prebufferBytes > 0 && (expected === null || expected > prebufferBytes);

  let released = !usePrebuffer;
  let buffered = 0;
  const pending: Buffer[] = [];
  let heldCb: (() => void) | null = null;
  let timer: NodeJS.Timeout | null = null;
  let self: Transform;

  const clearTimer = () => {
    if (timer) {
      clearTimeout(timer);
      timer = null;
    }
  };

  const flushPending = () => {
    clearTimer();
    for (const chunk of pending) self.push(chunk);
    pending.length = 0;
    buffered = 0;
    const cb = heldCb;
    heldCb = null;
    if (cb) cb();
  };

  const release = () => {
    if (released) return;
    released = true;
    flushPending();
  };

  self = new Transform({
    highWaterMark: capacityBytes,
    transform(chunk, _enc, cb) {
      if (released) {
        cb(null, chunk);
        return;
      }

      pending.push(chunk);
      buffered += chunk.length;

      if (!timer && prebufferMaxWaitMs > 0) {
        timer = setTimeout(release, prebufferMaxWaitMs);
        timer.unref?.();
      }

      if (buffered >= prebufferBytes) {
        released = true;
        flushPending();
        cb();
        return;
      }

      if (buffered >= capacityBytes) {
        // Segura o callback: o upstream (Drive) para de enviar até liberarmos
        heldCb = cb;
        return;
      }

      cb();
    },
    flush(cb) {
      released = true;
      flushPending();
      cb();
    },
    destroy(err, cb) {
      clearTimer();
      heldCb = null;
      cb(err);
    },
  });

  return self;
}
