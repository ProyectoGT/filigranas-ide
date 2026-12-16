import { launch as launchRuntime, probe as probeRuntime } from '../src-tauri/src/browser/runtime.mjs';

const mountBrowser = process.env.FILIGRANAS_MOUNT_CHROMIUM;
const candidates = mountBrowser ? [mountBrowser] : undefined;
// Cold Vite transforms can exceed the production proxy timeout on the Windows runner.
const runtimeOptions = candidates ? { candidates, localTimeoutMs: 30_000 } : undefined;

// A configured CI executable must exist. Report configuration errors instead of skipping mounts.
if (candidates) probeRuntime(candidates);

export function launch(config: Parameters<typeof launchRuntime>[0]) {
  return launchRuntime(config, candidates);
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
