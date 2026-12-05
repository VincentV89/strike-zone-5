// The barrel pin (domain-entities-scenario-harness section 5; BR-SH-86; T-SH-86). A new name is a
// contract change of contract-test-report: update the list below in the same review.

import { describe, expect, it } from 'vitest';
import * as barrel from './index';

const VALUES = [
  'HARNESS_CONFIG', 'MANUAL_SCRIPTS', 'ScriptedInput', 'availableMaps', 'buildTestReport', 'checkDeterminism',
  'hunter', 'idleLocked', 'patrolAndEngage', 'recordFromPerfRow', 'recordsFromDeterminism', 'recordsFromMatrix',
  'recordsFromScenario', 'recordsFromVerifyReport', 'renderManualScript', 'renderTestReport', 'runBotCountMatrix',
  'runHeadlessRound', 'runScenario', 'standingNotRun', 'validateManualScripts', 'walkLoop',
];

describe('barrel', () => {
  it('exports exactly the 22 value names', () => {
    expect(VALUES).toHaveLength(22);
    expect(Object.keys(barrel).sort()).toEqual([...VALUES].sort());
  });

  it('keeps internals out of the barrel', () => {
    for (const name of ['RosterMonitor', 'TraceDigest', 'fail', 'MESSAGES', 'checkStream', 'planFrom', 'runScenarioWith', 'valuesEqual', 'readOwn']) {
      expect(name in barrel).toBe(false);
    }
  });

  it('the exported names have the right kinds', () => {
    for (const name of ['runScenario', 'runHeadlessRound', 'runBotCountMatrix', 'availableMaps', 'patrolAndEngage', 'checkDeterminism', 'idleLocked', 'walkLoop', 'hunter', 'buildTestReport', 'renderTestReport', 'standingNotRun', 'validateManualScripts', 'renderManualScript']) {
      expect(typeof (barrel as Record<string, unknown>)[name]).toBe('function');
    }
    expect(typeof barrel.ScriptedInput).toBe('function');
    expect(Array.isArray(barrel.MANUAL_SCRIPTS)).toBe(true);
    expect(Object.isFrozen(barrel.HARNESS_CONFIG)).toBe(true);
  });
});
