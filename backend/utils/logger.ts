export type LogLevel = 'info' | 'warn' | 'error' | 'debug';

const SENSITIVE_KEY_RE =
  /token|secret|password|passwd|authorization|cookie|apikey|api_key|credential/i;

function safeStringify(value: unknown): string {
  const seen = new WeakSet<object>();
  try {
    return JSON.stringify(value, (key, val) => {
      if (key && SENSITIVE_KEY_RE.test(key) && val !== undefined && val !== null && val !== '') {
        return '[REDACTED]';
      }
      if (typeof val === 'bigint') {
        return String(val);
      }
      if (val instanceof Error) {
        return {
          name: val.name,
          message: val.message,
          stack: val.stack,
        };
      }
      if (val && typeof val === 'object') {
        if (seen.has(val)) {
          return '[Circular]';
        }
        seen.add(val);
      }
      return val;
    });
  } catch {
    return JSON.stringify({
      level: 'error',
      ts: Math.floor(Date.now() / 1000),
      msg: '[Unserializable log entry]',
    });
  }
}

function log(level: LogLevel, msg: string, meta?: Record<string, unknown>) {
  const entry = {
    level,
    ts: Math.floor(Date.now() / 1000),
    msg,
    ...meta,
  };
  const line = safeStringify(entry);
  if (level === 'error') {
    process.stderr.write(line + '\n');
  } else {
    process.stdout.write(line + '\n');
  }
}

export const logger = {
  info: (msg: string, meta?: Record<string, unknown>) => log('info', msg, meta),
  warn: (msg: string, meta?: Record<string, unknown>) => log('warn', msg, meta),
  error: (msg: string, meta?: Record<string, unknown>) => log('error', msg, meta),
  debug: (msg: string, meta?: Record<string, unknown>) => log('debug', msg, meta),
};
