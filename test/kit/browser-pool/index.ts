export {
  MICRO_FONT_BYTE_LENGTH,
  MICRO_FONT_CSS,
  MICRO_FONT_FAMILY,
  MICRO_FONT_REFERENCE_SAMPLES,
  MICRO_FONT_WOFF2_BASE64,
} from './micro-font-data.js';
export {
  buildDeterministicHtml,
  setDeterministicHtml,
  verifyMicroFontMetrics,
  type DeterministicHtmlOptions,
  type MicroFontMetricCheck,
} from './micro-font.js';
export {
  acquireSharedBrowser,
  closeSharedBrowser,
  createLoopbackFixtureServer,
  getWorkerBrowserLaunchCount,
  installZeroExternalNetworkGuard,
  runBatchStaticCases,
  withIsolatedPage,
  type BatchStaticCase,
  type BatchStaticOptions,
  type IsolatedPageOptions,
  type LoopbackFixtureServer,
  type NetworkGuardHandle,
} from './pool.js';
