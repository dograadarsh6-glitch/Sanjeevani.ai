export type LogLevel = 'debug' | 'info' | 'warn' | 'error';

const LEVEL_WEIGHT: Record<LogLevel, number> = {
  debug: 10,
  info: 20,
  warn: 30,
  error: 40,
};

function resolveConfiguredLevel(): LogLevel {
  const envLevel = (process.env.LOG_LEVEL || '').toLowerCase() as LogLevel;
  if (envLevel in LEVEL_WEIGHT) return envLevel;
  if (process.env.NODE_ENV === 'test') return 'error';
  return 'info';
}

function writeLog(level: LogLevel, message: string, context?: Record<string, unknown>): void {
  const minLevel = resolveConfiguredLevel();
  if (LEVEL_WEIGHT[level] < LEVEL_WEIGHT[minLevel]) return;

  const record: Record<string, unknown> = {
    timestamp: new Date().toISOString(),
    level,
    service: 'Sanjeevani.ai',
    message,
  };

  if (context && Object.keys(context).length > 0) {
    record.context = context;
  }

  const line = `${JSON.stringify(record)}\n`;
  if (level === 'error' || level === 'warn') {
    process.stderr.write(line);
  } else {
    process.stdout.write(line);
  }
}

/** Structured server logger with configurable LOG_LEVEL filtering. */
export const logger = {
  debug(message: string, context?: Record<string, unknown>): void {
    writeLog('debug', message, context);
  },
  info(message: string, context?: Record<string, unknown>): void {
    writeLog('info', message, context);
  },
  warn(message: string, context?: Record<string, unknown>): void {
    writeLog('warn', message, context);
  },
  error(message: string, context?: Record<string, unknown>): void {
    writeLog('error', message, context);
  },
};
