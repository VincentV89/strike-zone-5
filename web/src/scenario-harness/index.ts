// Public surface of scenario-harness (contract-test-report; domain-entities-scenario-harness
// section 5). Other code imports this unit only through this file: `../scenario-harness/index`.
// Nothing outside the unit may import it, and web/src/main.ts does not: it is test tooling and
// never part of web/dist. A new name is a contract change: update the name lists in
// index.test.ts in the same review. RosterMonitor, TraceDigest, the structural comparer, fail,
// the message table, the stream checks and every helper are internal and exported from their
// files for the unit's own tests only.

export { runScenario } from './run-scenario';
export { availableMaps, patrolAndEngage, runBotCountMatrix, runHeadlessRound } from './headless-round';
export type {
  HeadlessRoundOptions,
  HeadlessRoundResult,
  MatrixOptions,
  MatrixResult,
  MatrixRun,
} from './headless-round';
export { checkDeterminism } from './determinism';
export type { DeterminismResult } from './determinism';
export { ScriptedInput } from './scripted-input';
export { hunter, idleLocked, walkLoop } from './player-policy';
export {
  buildTestReport,
  recordFromPerfRow,
  recordsFromDeterminism,
  recordsFromMatrix,
  recordsFromScenario,
  recordsFromVerifyReport,
  renderTestReport,
  standingNotRun,
} from './test-report';
export type {
  BlockerClass,
  EnvironmentFacts,
  NotRunRecord,
  PerfAttestation,
  PerfRule,
  ReportDefect,
  ReportDefectCode,
  RunFacts,
  Runner,
  TestReport,
  TestReportInput,
  TestReportOptions,
  TestRunRecord,
} from './test-report';
export { MANUAL_SCRIPTS, renderManualScript, validateManualScripts } from './manual-scripts';
export { HARNESS_CONFIG } from './harness-config';
export type {
  DefectCode,
  EngagementCounters,
  EvaluationCounters,
  Finding,
  ManualScript,
  ManualScriptRef,
  PlayerPolicy,
  PlayerPolicyFactory,
  PolicyContext,
  PremiseCode,
  PressAction,
  QualityId,
  RoundSummary,
  ScenarioDef,
  ScenarioResult,
  ScenarioStatus,
  ScriptAction,
} from './harness-config';
