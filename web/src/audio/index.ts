// Public surface of the audio unit (contract-audio-api; domain-entities-audio section 6).
//
// Other features import this file only: `../audio/index`. The browser shim is NOT exported here,
// because the core lint rule forbids a core file importing a .dom module; game-runtime imports
// createAudioEngine from `../audio/audio-engine.dom` by file path, from a browser-bound file.
// Two values and eleven types. A new export is a contract change: update the name lists in
// unit-boundary.test.ts in the same review.

export { createAudioEngineCore } from './audio-engine';
export { AUDIO_SOUND_IDS } from './audio-config';
export type {
  AudioEngine,
  AudioEngineOptions,
  AudioPort,
  AudioStatus,
  EngineState,
  LayerPlan,
  PortStart,
  SoundId,
  UiSoundId,
  UnavailableReason,
  VoicePlan,
} from './audio-types';
