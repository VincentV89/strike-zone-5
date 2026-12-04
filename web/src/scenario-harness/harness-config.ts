// Constants, the closed message table, the shared types of the scenario side and the four total
// primitives of scenario-harness (business-rules-scenario-harness sections 1 and 2.12; gates
// GT-SH-1 to GT-SH-3 of security-design-scenario-harness).
//
// This file holds the only throw site of the unit (fail, with a literal at every call site) and
// the only four try statements (readOwn, isList, attempt, describeCaught). Nothing here reads a
// clock, a file or a Node module. A new number belongs in HARNESS_CONFIG, and tests import it.

import type { MapId } from '../maps/index';
import type { BotCount, Difficulty } from '../match-setup/index';
import type { GameView, RoundDiagnostics, SessionCounters, SimEvent } from '../round-engine/index';
import type { Rng, SimInput } from '../sim-core/index';
import { InvariantError } from '../sim-core/index';

export const HARNESS_CONFIG = Object.freeze({
  MATRIX_COUNTS: Object.freeze([1, 5, 10, 20] as const),
  DEFAULT_SEED: 7,
  DETERMINISM_SEED: 11,
  TARGET_SECONDS: 60,
  SWEEP_SECONDS: 20,
  DETERMINISM_COMBAT_SECONDS: 10,
  PLAN_RESET_COMBAT_TICKS: 300,
  MAX_COMBAT_SECONDS: 600,
  MAX_ROUNDS_DEFAULT: 40,
  MAX_ROUNDS_CAP: 100,
  AWAIT_CAP_STEPS: 600,
  MAX_EVENTS: 200_000,
  MAX_FINDINGS: 50,
  STUCK_TICKS: 600,
  STUCK_DISTANCE: 0.5,
  SOLID_SAMPLE_EVERY: 15,
  BOT_MID_HEIGHT: 0.9,
  SCRIPT_MAX_TICKS: 36_000,
  ID_MAX: 64,
  LIST_CAP: 500,
  TITLE_CAP: 120,
  TEXT_CAP: 400,
  OUTPUT_CAP: 400,
  PERF_MIN_DURATION_S: 60,
  PERF_DURATION_TOLERANCE_S: 0.5,
  PERF_TARGET_5: 60,
  PERF_TARGET_20: 30,
  MAX_ENGINES: 40,
  KEYS_PER_LEVEL: 16,
  NAME_CUT: 64,
  MESSAGE_CUT: 200,
  DETAIL_CUT: 120,
  SPACING_SQ: 4,
  BOUNDS_TOLERANCE: 0.001,
  SOLID_SHRINK: 1e-6,
  MIN_ENGAGE_BOTS: 5,
  MAX_SEED: 4_294_967_295,
  PLANNED_RESET_MAX: 3_600_000,
  CALIBRATION_COUNTS: 100,
});

/** The twelve literals of BR-SH-81. Every fail call site carries its own copy of one of them. */
export const MESSAGES = Object.freeze([
  'scenario: definition is not an object',
  'scenario: id is not usable',
  'scenario: bot count is not offered',
  'scenario: difficulty is not offered',
  'scenario: seed is not an integer in range',
  'scenario: combat seconds is not an integer in range',
  'scenario: continuation or round cap is not usable',
  'scenario: input source is not usable',
  'scenario: map is not usable',
  'scripted input: tick count is not an integer in range',
  'scripted input: action is not known',
  'scripted input: script is too long',
] as const);

export function fail(message: string): never {
  throw new InvariantError(message);
}

/** Own data property or undefined. An accessor, an inherited value, a revoked proxy or a throw all read as absent. */
export function readOwn(source: unknown, key: string): unknown {
  try {
    if (typeof source !== 'object' || source === null) return undefined;
    const descriptor = Object.getOwnPropertyDescriptor(source, key);
    return descriptor !== undefined && 'value' in descriptor ? descriptor.value : undefined;
  } catch {
    return undefined;
  }
}

export function isList(value: unknown): value is readonly unknown[] {
  try {
    return Array.isArray(value);
  } catch {
    return false;
  }
}

/** Cut by UTF-16 units; a trailing high surrogate is dropped so no half pair is stored. */
export function cutUnits(text: string, max: number): string {
  if (text.length <= max) return text;
  const code = text.charCodeAt(max - 1);
  const end = code >= 0xd800 && code <= 0xdbff ? max - 1 : max;
  return text.slice(0, end);
}

export type CallLabel =
  | 'create'
  | 'step'
  | 'reset'
  | 'drain'
  | 'view'
  | 'result'
  | 'diagnostics'
  | 'policy';

export type Attempt<T> =
  | { readonly ok: true; readonly value: T }
  | {
      readonly ok: false;
      readonly label: CallLabel;
      readonly name: string;
      readonly message: string;
    };

/** Name (string only, cut) and, for an InvariantError only, the message (cut). Never stringifies a value. */
export function describeCaught(caught: unknown): { name: string; message: string } {
  let name = 'unknown';
  let message = '';
  try {
    if (typeof caught === 'object' && caught !== null) {
      const rawName = Reflect.get(caught, 'name');
      if (typeof rawName === 'string') name = cutUnits(rawName, HARNESS_CONFIG.NAME_CUT);
      if (caught instanceof InvariantError) {
        const rawMessage = Reflect.get(caught, 'message');
        if (typeof rawMessage === 'string') {
          message = cutUnits(rawMessage, HARNESS_CONFIG.MESSAGE_CUT);
        }
      }
    }
  } catch {
    name = 'unknown';
    message = '';
  }
  return { name, message };
}

/** The funnel for every call into the engine, a policy, a view or a result reader. */
export function attempt<T>(label: CallLabel, fn: () => T): Attempt<T> {
  try {
    return { ok: true, value: fn() };
  } catch (caught) {
    const described = describeCaught(caught);
    return { ok: false, label, name: described.name, message: described.message };
  }
}

/** Own string keys only (at most 16 per level), data properties only, nested objects one level deep. */
export function isDataOnly(value: unknown, depth: number): boolean {
  if (typeof value !== 'object' || value === null) return false;
  const keys = Reflect.ownKeys(value);
  if (keys.length > HARNESS_CONFIG.KEYS_PER_LEVEL) return false;
  for (let i = 0; i < keys.length; i++) {
    const key = keys[i];
    if (typeof key !== 'string') return false;
    const descriptor = Object.getOwnPropertyDescriptor(value, key);
    if (descriptor === undefined || !('value' in descriptor)) return false;
    const inner: unknown = descriptor.value;
    if (typeof inner === 'object' && inner !== null) {
      if (depth >= 2 || !isDataOnly(inner, depth + 1)) return false;
    }
  }
  return true;
}

/** FNV-1a needs Math.imul: a plain product exceeds 2^53 (security-requirements AM-NFR-SH). */
export function numText(n: number): string {
  return n === 0 && 1 / n < 0 ? '-0' : String(n);
}

export function isCount(value: unknown, min: number, max: number): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= min && value <= max;
}

// ---------------------------------------------------------------------------------------------
// Shared types of the scenario side (domain-entities-scenario-harness section 4).

export type QualityId = 'low' | 'medium' | 'high';
export type ScriptAction =
  | 'forward'
  | 'back'
  | 'left'
  | 'right'
  | 'sprint'
  | 'crouch'
  | 'scope'
  | 'fire';
export type PressAction = 'fire' | 'reload' | 'jump';

export interface PolicyContext {
  readonly view: GameView;
  readonly previous: GameView;
  /** Global step, or roundStep under roundInput 'repeat'. */
  readonly step: number;
  /** 0 under roundInput 'repeat'. */
  readonly round: number;
  readonly roundStep: number;
  readonly combatTick: number;
  readonly rng: Rng;
}

export type CalibrationState = 'pending' | 'ok' | 'failed';

/** A policy reads the context only. A stateful policy may expose its calibration state. */
export type PlayerPolicy = ((ctx: PolicyContext) => SimInput) & {
  readonly calibration?: () => CalibrationState;
};
/** Called once per round under 'repeat' and once per run under 'continue'. */
export type PlayerPolicyFactory = () => PlayerPolicy;

export interface ScenarioDef {
  readonly id: string;
  readonly map: MapId;
  readonly bots: BotCount;
  readonly difficulty: Difficulty;
  readonly seed: number;
  readonly combatSeconds: number;
  readonly input: readonly SimInput[] | PlayerPolicyFactory;
  readonly continuation: 'stop' | 'reset';
  readonly maxRounds?: number;
  readonly roundInput?: 'continue' | 'repeat';
  readonly plannedResetStep?: number;
  readonly keepEvents?: boolean;
  readonly requireEngagement?: boolean;
  readonly engagementControl?: 'defect' | 'premise';
  readonly stuckMonitor?: boolean;
  readonly profile?: QualityId;
}

export type DefectCode =
  | 'exception'
  | 'policy-threw'
  | 'roster-count'
  | 'roster-spacing'
  | 'bot-invalid'
  | 'bot-in-solid'
  | 'bot-stuck'
  | 'stream-violation'
  | 'stats-mismatch'
  | 'diagnostics-nonzero'
  | 'phase-stall'
  | 'step-cap'
  | 'event-cap'
  | 'bad-event'
  | 'blind-roster'
  | 'digest-mismatch'
  | 'event-mismatch'
  | 'reset-mismatch';
export type PremiseCode =
  | 'map-unavailable'
  | 'round-cap'
  | 'no-engagement'
  | 'seed-insensitive'
  | 'calibration-failed'
  | 'window-not-reached';
export type ScenarioStatus = 'passed' | 'failed' | 'inconclusive';

export const DEFECT_CODES: readonly DefectCode[] = Object.freeze([
  'exception',
  'policy-threw',
  'roster-count',
  'roster-spacing',
  'bot-invalid',
  'bot-in-solid',
  'bot-stuck',
  'stream-violation',
  'stats-mismatch',
  'diagnostics-nonzero',
  'phase-stall',
  'step-cap',
  'event-cap',
  'bad-event',
  'blind-roster',
  'digest-mismatch',
  'event-mismatch',
  'reset-mismatch',
] as const);
export const PREMISE_CODES: readonly PremiseCode[] = Object.freeze([
  'map-unavailable',
  'round-cap',
  'no-engagement',
  'seed-insensitive',
  'calibration-failed',
  'window-not-reached',
] as const);

export interface Finding {
  readonly code: DefectCode | PremiseCode;
  readonly severity: 'defect' | 'premise';
  readonly round: number;
  readonly tick: number;
  /** At most 120 characters; a closed literal, a label, or numbers. Never a received value. */
  readonly detail: string;
}

export interface RoundSummary {
  readonly index: number;
  readonly steps: number;
  readonly combatTicks: number;
  readonly outcome: 'target' | 'Victory' | 'Defeat' | 'abandoned';
  readonly reason: string;
  readonly kills: number;
  readonly deaths: number;
  readonly headshots: number;
  readonly shotsFired: number;
  readonly shotsHit: number;
  readonly botShots: number;
  readonly playerShots: number;
  readonly session: SessionCounters;
  /** FNV-1a 32 over this round's steps; comparable inside one process only. */
  readonly digest: number;
}

export interface EngagementCounters {
  readonly botsSeenEngaged: number;
  readonly botShots: number;
  readonly botHitsOnPlayer: number;
  readonly playerHitsOnBot: number;
}

export interface EvaluationCounters {
  readonly startChecks: number;
  readonly combatTicksMonitored: number;
  readonly longestCombatSpan: number;
  readonly botsEvaluatedForStuck: number;
  readonly stuckChecks: number;
  readonly solidChecks: number;
}

export interface ScenarioResult {
  readonly id: string;
  readonly status: ScenarioStatus;
  readonly findings: readonly Finding[];
  readonly droppedFindings: number;
  readonly rounds: readonly RoundSummary[];
  readonly totals: {
    readonly steps: number;
    readonly combatTicks: number;
    readonly events: number;
  };
  readonly start: { readonly bots: number; readonly alive: number; readonly enemies: number };
  readonly counters: EngagementCounters;
  readonly evaluation: EvaluationCounters;
  readonly diagnostics: RoundDiagnostics | null;
  /** FNV-1a 32 over exact decimal strings; comparable inside one process only. */
  readonly digest: number;
  readonly events: readonly SimEvent[] | null;
  /** Events per round segment, kept only with keepEvents. */
  readonly segments: readonly (readonly SimEvent[])[] | null;
  readonly regionsVisited: readonly number[] | null;
}

export interface ManualScript {
  readonly id: string;
  readonly title: string;
  readonly covers: readonly string[];
  readonly stories: readonly string[];
  readonly preconditions: readonly string[];
  readonly steps: readonly string[];
  readonly expected: readonly string[];
  readonly record: readonly string[];
}
export interface ManualScriptRef {
  readonly id: string;
  readonly title: string;
  /** docs/manual-tests/<id>.md; the entry creates a ref only for a non-empty existing file. */
  readonly path: string;
}

// ---------------------------------------------------------------------------------------------
// Text hygiene shared by the report and the script renderer (BR-SH-63; gate GT-SH-6). Both are
// charCode loops, linear, with no regular expression.

function isStrippedCode(c: number): boolean {
  return (
    c < 0x20 ||
    (c >= 0x7f && c <= 0x9f) ||
    c === 0x2028 ||
    c === 0x2029 ||
    c === 0x061c ||
    (c >= 0x200b && c <= 0x200f) ||
    (c >= 0x202a && c <= 0x202e) ||
    (c >= 0x2060 && c <= 0x2064) ||
    (c >= 0x2066 && c <= 0x2069) ||
    c === 0xfeff ||
    (c >= 0xd800 && c <= 0xdfff)
  );
}

/** One line: controls, bidi marks and lone surrogates become a space; cut by code point at `cap`. */
export function singleLine(text: string, cap: number): string {
  let out = '';
  let count = 0;
  let i = 0;
  while (i < text.length && count < cap) {
    const cp = text.codePointAt(i);
    if (cp === undefined) break;
    const width = cp > 0xffff ? 2 : 1;
    out += isStrippedCode(cp) ? ' ' : String.fromCodePoint(cp);
    i += width;
    count += 1;
  }
  return out;
}

const ESCAPED = '\\|`<>[]*_#~';

/** Escapes the 11 markdown characters with a backslash. */
export function escapeMarkdown(text: string): string {
  let out = '';
  for (let i = 0; i < text.length; i++) {
    const ch = text.charAt(i);
    out += ESCAPED.includes(ch) ? '\\' + ch : ch;
  }
  return out;
}

/** `MS-` then characters A-Z, 0-9 and a hyphen, at most 64 characters in all. */
export function isScriptId(value: unknown): value is string {
  if (typeof value !== 'string' || value.length < 4 || value.length > HARNESS_CONFIG.ID_MAX) return false;
  if (value.slice(0, 3) !== 'MS-') return false;
  for (let i = 3; i < value.length; i++) {
    const c = value.charCodeAt(i);
    const ok = (c >= 65 && c <= 90) || (c >= 48 && c <= 57) || (c === 45 && i > 3);
    if (!ok) return false;
  }
  return true;
}

/** `[A-Za-z0-9][A-Za-z0-9._:-]{0,63}` for record ids. */
export function isRecordId(value: unknown): value is string {
  if (typeof value !== 'string' || value.length < 1 || value.length > HARNESS_CONFIG.ID_MAX) return false;
  for (let i = 0; i < value.length; i++) {
    const c = value.charCodeAt(i);
    const alnum = (c >= 65 && c <= 90) || (c >= 97 && c <= 122) || (c >= 48 && c <= 57);
    const punct = c === 46 || c === 95 || c === 58 || c === 45;
    if (!(alnum || (i > 0 && punct))) return false;
  }
  return true;
}
