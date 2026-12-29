import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { launch as launchRuntime, probe as probeRuntime } from '../src-tauri/src/browser/runtime.mjs';

// Local Windows mounts match CI: the product prefers Edge there, whose startup stalls under load.
const windowsChrome = join(process.env.PROGRAMFILES || 'C:/Program Files', 'Google/Chrome/Application/chrome.exe');
const mountBrowser = process.env.FILIGRANAS_MOUNT_CHROMIUM ||
  (process.platform === 'win32' && existsSync(windowsChrome) ? windowsChrome : undefined);
const candidates = mountBrowser ? [mountBrowser] : undefined;
// Cold Vite transforms can exceed the production proxy timeout on the Windows runner.
// Only the mounts ask for the extra Page.navigate diagnosis and cookie-store readiness (#298);
// the product and the CI warm-up never do.
const runtimeOptions = {
  diagnoseNavigation: true,
  waitForCookieStore: true,
  ...(candidates ? { candidates, localTimeoutMs: 30_000 } : {}),
};

// A configured executable must exist. Report configuration errors instead of skipping mounts.
if (candidates) probeRuntime(candidates);

export async function launch(config: Parameters<typeof launchRuntime>[0]) {
  try {
    return await launchRuntime(config, runtimeOptions);
  } catch (error) {
    if (!candidates || !(error instanceof Error) ||
        !error.message.startsWith('qa_timeout_uncertain: Target.setAutoAttach ')) throw error;

    // At this point no app navigation or test action has run. The failed launch closed its proxy.
    console.warn(`[chromium] Reintentando el arranque tras ${error.message}`);
    return launchRuntime(config, runtimeOptions);
  }
}

export function probe() {
  return probeRuntime(candidates);
}
