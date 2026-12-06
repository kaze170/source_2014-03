/** Minimal leveled logger. LOG_LEVEL=debug|info|warn|error */
const LEVELS = { debug: 10, info: 20, warn: 30, error: 40 } as const;
type Level = keyof typeof LEVELS;
let current: number = LEVELS[(process.env.LOG_LEVEL as Level) ?? 'info'] ?? LEVELS.info;
export function setLogLevel(l: Level) { current = LEVELS[l]; }
function out(l: Level, tag: string, args: unknown[]) {
  if (LEVELS[l] < current) return;
  const ts = new Date().toISOString().slice(11, 23);
  (l === 'error' || l === 'warn' ? console.error : console.log)(`${ts} ${l.toUpperCase().padEnd(5)} [${tag}]`, ...args);
}
export function logger(tag: string) {
  return {
    debug: (...a: unknown[]) => out('debug', tag, a),
    info: (...a: unknown[]) => out('info', tag, a),
    warn: (...a: unknown[]) => out('warn', tag, a),
    error: (...a: unknown[]) => out('error', tag, a),
  };
}
