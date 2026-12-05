// Public surface of the quality-profile module (contract-quality-profiles). Consumers import this
// file only, by relative path.

export { QUALITY_PROFILES, getQualityProfile } from './quality-profiles';
export type { QualityProfile } from './quality-profiles';
export {
  FrameTelemetry,
  MACHINE_MAX_CODE_POINTS,
  SAMPLE_CEILING_MS,
  SAMPLE_FLOOR_MS,
  TELEMETRY_DEFAULT_CAPACITY,
  TELEMETRY_MAX_CAPACITY,
  sanitizeMachineText,
} from './frame-telemetry';
export type { FrameSummary, NotRunReason, PerfReportRow, ReportContext } from './frame-telemetry';
