import { launch as launchRuntime, probe as probeRuntime } from '../src-tauri/src/browser/runtime.mjs';
import { copyTemplate, mountBrowser } from './chromiumProfile.mjs';

export const MAC_CHROME_FOR_TESTING =
  '/Applications/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing';

const macDefaultCandidates = [
  MAC_CHROME_FOR_TESTING,
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
] as const;

export function resolveMountCandidates(
  configuredBrowser: string | undefined = mountBrowser,
  platform: NodeJS.Platform = process.platform,
): string[] | undefined {
  if (configuredBrowser) return [configuredBrowser];
  // macOS CI pre-installs Chrome for Testing alongside branded Chrome (#362).
  // Branded Chrome self-updates in-place mid-suite (leaving codesign=exit=1 in #389/52713182657)
  // and creates per-launch code_sign_clone bundles; Chrome for Testing has neither.
  return platform === 'darwin' ? [...macDefaultCandidates] : undefined;
}

export function buildMountRuntimeOptions(
  configuredBrowser: string | undefined = mountBrowser,
  platform: NodeJS.Platform = process.platform,
  profileOptions: Record<string, unknown> = mountProfileOptions,
) {
  const resolvedCandidates = resolveMountCandidates(configuredBrowser, platform);
  // Cold Vite transforms can exceed the production proxy timeout on the Windows runner.
  // Only the mounts ask for the extra Page.navigate diagnosis and cookie-store readiness (#298);
  // the product and the CI warm-up never do.
  return {
    diagnoseNavigation: true,
    waitForCookieStore: true,
    ...(resolvedCandidates ? { candidates: resolvedCandidates } : {}),
    ...(configuredBrowser ? { localTimeoutMs: 30_000 } : {}),
    ...profileOptions,
  };
}

export function shouldRetryStartup(
  error: unknown,
  configuredBrowser: string | undefined = mountBrowser,
): boolean {
  return Boolean(
    configuredBrowser &&
    error instanceof Error &&
    error.message.startsWith('qa_timeout_uncertain: Target.setAutoAttach '),
  );
}

// Local Windows mounts match CI: the product prefers Edge there, whose startup stalls under load.
const candidates = resolveMountCandidates();
const suiteRoot = process.env.FILIGRANAS_CHROMIUM_SUITE_ROOT;
export const mountProfileOptions = suiteRoot && mountBrowser
  ? { candidates: [mountBrowser], testProfile: { create: () => copyTemplate(suiteRoot, mountBrowser) } }
  : {};
const runtimeOptions = buildMountRuntimeOptions();

// A configured executable must exist. Report configuration errors instead of skipping mounts.
if (mountBrowser) probeRuntime([mountBrowser]);

export async function launch(config: Parameters<typeof launchRuntime>[0]) {
  try {
    return await launchRuntime(config, runtimeOptions);
  } catch (error) {
    if (!shouldRetryStartup(error)) throw error;

    // At this point no app navigation or test action has run. The failed launch closed its proxy.
    console.warn(`[chromium] Reintentando el arranque tras ${(error as Error).message}`);
    return launchRuntime(config, runtimeOptions);
  }
}

export function probe() {
  return probeRuntime(candidates);
}
