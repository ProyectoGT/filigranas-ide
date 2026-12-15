import { launch as launchRuntime, probe as probeRuntime } from '../src-tauri/src/browser/runtime.mjs';

const mountBrowser = process.env.FILIGRANAS_MOUNT_CHROMIUM;
const candidates = mountBrowser ? [mountBrowser] : undefined;

// A configured CI executable must exist. Report configuration errors instead of skipping mounts.
if (candidates) probeRuntime(candidates);

export function launch(config: Parameters<typeof launchRuntime>[0]) {
  return launchRuntime(config, candidates);
}

export function probe() {
  return probeRuntime(candidates);
}
