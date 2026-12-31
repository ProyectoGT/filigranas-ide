export interface WaitUntilOptions {
  timeoutMs?: number;
  intervalMs?: number;
  minPolls?: number;
  diag?: (() => string) | null;
  ignoreErrors?: boolean;
  sleep?: (ms: number) => Promise<void>;
  now?: () => number;
}

export type CreateWaitUntilDefaults = Omit<WaitUntilOptions, 'diag'>;

const defaultSleep = (ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms));

export async function waitUntil(
  fn: () => unknown | Promise<unknown>,
  msg: string,
  timeoutOrOptions?: number | WaitUntilOptions,
  diagArg?: (() => string) | null,
): Promise<void> {
  const opts: WaitUntilOptions =
    typeof timeoutOrOptions === 'object' && timeoutOrOptions !== null
      ? timeoutOrOptions
      : { timeoutMs: timeoutOrOptions, diag: diagArg };
  const timeoutMs = opts.timeoutMs ?? 4000;
  const intervalMs = opts.intervalMs ?? 20;
  const minPolls = opts.minPolls ?? 0;
  const diag = opts.diag ?? null;
  const ignoreErrors = opts.ignoreErrors ?? false;
  const sleep = opts.sleep ?? defaultSleep;
  const now = opts.now ?? Date.now;

  const isThenable = (v: unknown): v is PromiseLike<unknown> =>
    (typeof v === 'object' || typeof v === 'function') && v !== null && typeof (v as PromiseLike<unknown>).then === 'function';

  const evalCondition = (): unknown | PromiseLike<unknown> => {
    if (!ignoreErrors) return fn();
    try {
      const res = fn();
      return isThenable(res) ? res.then(undefined, () => false) : res;
    } catch {
      return false;
    }
  };

  const t0 = now();
  let polls = 0;
  let maxTickMs = 0;
  while (now() - t0 < timeoutMs || polls + 1 < minPolls) {
    polls++;
    const res = evalCondition();
    if (isThenable(res) ? Boolean(await res) : Boolean(res)) return;
    const tickStart = now();
    await sleep(intervalMs);
    const tickMs = now() - tickStart;
    if (tickMs > maxTickMs) maxTickMs = tickMs;
  }
  // Comprobación final al agotar el plazo: un solo tick retrasado puede
  // superar timeoutMs cuando la condición ya se cumplía (#386, #393, #395).
  polls++;
  const finalRes = evalCondition();
  if (isThenable(finalRes) ? Boolean(await finalRes) : Boolean(finalRes)) return;

  let extra = '';
  if (diag) {
    try {
      const detail = diag();
      if (detail) extra = ' ' + detail;
    } catch (err) {
      const diagErr = err instanceof Error ? err.message : String(err);
      extra = ' [diag error: ' + diagErr + ']';
    }
  }
  throw new Error(
    'Timeout: ' + msg +
    ' (elapsed=' + Math.round(now() - t0) + 'ms polls=' + polls + ' maxTick=' + Math.round(maxTickMs) + 'ms' + extra + ')',
  );
}

export function createWaitUntil(defaults: CreateWaitUntilDefaults = {}) {
  return (
    fn: () => unknown | Promise<unknown>,
    msg: string,
    timeoutMs?: number,
    diag?: (() => string) | null,
  ): Promise<void> => waitUntil(fn, msg, {
    ...defaults,
    timeoutMs: timeoutMs ?? defaults.timeoutMs,
    diag,
  });
}
