import assert from 'node:assert/strict';
import test from 'node:test';

import * as compat from '../src/designCanvasModel.ts';
import {
  CANVAS_CONSTRAINT,
  buildIsolatedIframeProps,
  sidebarReference,
  starterFrames,
} from '../src/studio/index.ts';
import type { StudioArtifactPreview } from '../src/ipc.ts';

function samplePreview(overrides?: Partial<StudioArtifactPreview['preview']>, verifiedSha256 = true): StudioArtifactPreview {
  return {
    artifact: {
      id: 1,
      project: '/repo/a',
      logicalKey: 'mockup',
      version: 1,
      title: 'Mockup',
      mime: 'text/html',
      sha256: 'a'.repeat(64),
      bytes: 120,
      workId: null,
      sessionId: null,
      runId: null,
      originKind: 'agent',
      originRef: 'thread:1/msg:1',
      parentArtifactId: null,
      status: 'ready',
      reviewState: 'draft',
      approvedAt: null,
      previewCsp: "default-src 'none'; connect-src 'none';",
      iframeSandbox: '',
      createdAt: 1,
    },
    preview: {
      renderMode: 'html_interactive',
      csp: "default-src 'none'; script-src 'unsafe-inline'; connect-src 'none';",
      iframeSandbox: 'allow-scripts',
      htmlDocument: '<!doctype html><html><body><button>Ok</button></body></html>',
      contentUtf8: null,
      contentBase64: null,
      blockedThreats: [],
      implicitExecutionBlocked: true,
      ...overrides,
    },
    verifiedSha256,
  };
}

test('studio unifica designCanvasModel conservando compatibilidad de reexportación', () => {
  assert.equal(compat.CANVAS_CONSTRAINT, CANVAS_CONSTRAINT);
  assert.equal(compat.sidebarReference, sidebarReference);
  assert.equal(compat.starterFrames, starterFrames);
});

test('T26 cliente: buildIsolatedIframeProps acepta HTML interactivo aislado y bloquea allow-same-origin o CSP débil', () => {
  const interactive = buildIsolatedIframeProps(samplePreview());
  assert.equal(interactive.sandbox, 'allow-scripts');
  assert.equal(interactive.referrerPolicy, 'no-referrer');
  assert.ok(interactive.srcDoc.includes('<button>Ok</button>'));

  const staticSvg = buildIsolatedIframeProps(
    samplePreview({
      renderMode: 'svg',
      iframeSandbox: '',
      csp: "default-src 'none'; connect-src 'none';",
    }),
  );
  assert.equal(staticSvg.sandbox, '');

  assert.throws(
    () => buildIsolatedIframeProps(samplePreview({ iframeSandbox: 'allow-scripts allow-same-origin' })),
    /sandbox prohibido/i,
  );
  assert.throws(
    () => buildIsolatedIframeProps(samplePreview({ csp: "default-src *" })),
    /CSP insuficiente/i,
  );
  assert.throws(
    () => buildIsolatedIframeProps(samplePreview({}, false)),
    /SHA-256/i,
  );
});
