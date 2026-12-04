// Tests of voice-pool.ts (BR-AU-POOL-01 to 06, T-AU-POOL-1 to 5, T-AU-165; SDD-AU-8).

import { describe, expect, it } from 'vitest';
import { AUDIO_CONFIG } from './audio-config';
import type { Priority } from './audio-types';
import { VoicePool } from './voice-pool';

function filled(priorities: readonly Priority[], stopS = 10): VoicePool {
  const pool = new VoicePool();
  priorities.forEach((priority, id) => {
    expect(pool.commit(id, stopS + id, priority)).toBe('ok');
  });
  return pool;
}
function sixteen(priority: Priority): Priority[] {
  return Array.from({ length: 16 }, () => priority);
}

describe('capacity (BR-AU-POOL-01)', () => {
  it('admits up to 16 voices, then refuses a commit as full (T-AU-POOL-1, T-AU-165)', () => {
    const pool = filled(sixteen(1));
    expect(pool.size()).toBe(AUDIO_CONFIG.MAX_VOICES);
    expect(pool.commit(99, 50, 3)).toBe('full');
    expect(pool.size()).toBe(16);
    expect(pool.has(99)).toBe(false);
  });

  it('a duplicate id is refused and nothing is stored', () => {
    const pool = filled([1, 1]);
    expect(pool.commit(1, 99, 3)).toBe('duplicate');
    expect(pool.size()).toBe(2);
  });

  it('admit is a query: it changes nothing', () => {
    const pool = filled(sixteen(1));
    pool.admit(3);
    pool.admit(0);
    expect(pool.size()).toBe(16);
  });
});

describe('expiry (BR-AU-POOL-02)', () => {
  it('removes voices whose stop time is at or before now (T-AU-POOL-2)', () => {
    const pool = new VoicePool();
    pool.commit(1, 5, 1);
    pool.commit(2, 6, 1);
    pool.commit(3, 7, 1);
    pool.expire(5);
    expect(pool.size()).toBe(2);
    expect(pool.has(1)).toBe(false);
    pool.expire(6.5);
    expect(pool.size()).toBe(1);
    pool.expire(100);
    expect(pool.size()).toBe(0);
  });
});

describe('admission (BR-AU-POOL-03)', () => {
  it('with room, the verdict is ok', () => {
    expect(new VoicePool().admit(0)).toEqual({ kind: 'ok' });
    expect(filled(sixteen(1).slice(0, 15)).admit(0)).toEqual({ kind: 'ok' });
  });

  it('a full pool steals a strictly lower priority and drops otherwise (T-AU-POOL-3, 4)', () => {
    const pool = filled(sixteen(1));
    expect(pool.admit(2).kind).toBe('steal');
    expect(pool.admit(3).kind).toBe('steal');
    expect(pool.admit(1)).toEqual({ kind: 'drop' });
    expect(pool.admit(0)).toEqual({ kind: 'drop' });
  });

  it('the victim has the lowest priority, then the earliest stop time, then the earliest order', () => {
    const priorities: Priority[] = sixteen(2);
    priorities[7] = 0;
    priorities[9] = 0;
    const pool = new VoicePool();
    priorities.forEach((priority, id) => {
      // voice 9 stops earlier than voice 7, both are priority 0
      pool.commit(id, id === 9 ? 3 : 10 + id, priority);
    });
    expect(pool.admit(1)).toEqual({ kind: 'steal', id: 9 });
    pool.remove(9);
    expect(pool.commit(50, 40, 2)).toBe('ok');
    expect(pool.admit(1)).toEqual({ kind: 'steal', id: 7 });
  });

  it('equal priority and equal stop time: the earliest admitted goes first', () => {
    const pool = new VoicePool();
    for (let id = 20; id < 36; id++) pool.commit(id, 9, 1);
    expect(pool.admit(2)).toEqual({ kind: 'steal', id: 20 });
  });

  it('remove frees one slot', () => {
    const pool = filled(sixteen(1));
    pool.remove(4);
    expect(pool.size()).toBe(15);
    expect(pool.commit(77, 30, 1)).toBe('ok');
    pool.remove(12345);
    expect(pool.size()).toBe(16);
  });
});

describe('the model of NC-AUF-4 (20 bot shots, 4 hit confirms, a footstep)', () => {
  it('admits 16, drops the rest, hit confirms steal four bot voices, the footstep is dropped', () => {
    const pool = new VoicePool();
    let id = 0;
    let admitted = 0;
    let dropped = 0;
    let stolen = 0;
    const ask = (priority: Priority): void => {
      const verdict = pool.admit(priority);
      if (verdict.kind === 'drop') {
        dropped += 1;
        return;
      }
      if (verdict.kind === 'steal') {
        pool.remove(verdict.id);
        stolen += 1;
      }
      id += 1;
      expect(pool.commit(id, 100 + id, priority)).toBe('ok');
      admitted += 1;
    };
    for (let i = 0; i < 20; i++) ask(1);
    for (let i = 0; i < 4; i++) ask(2);
    ask(0);
    expect(stolen).toBe(4);
    expect(dropped).toBe(5);
    expect(admitted).toBe(20);
    expect(pool.size()).toBe(16);
  });
});

describe('arithmetic of one call (T-AU-110)', () => {
  it('256 cues with priorities rising in four blocks of 64 give at most 64 plays and 48 steals', () => {
    const pool = new VoicePool();
    let plays = 0;
    let steals = 0;
    let id = 0;
    for (let block = 0; block < 4; block++) {
      for (let i = 0; i < 64; i++) {
        const priority = block as Priority;
        const verdict = pool.admit(priority);
        if (verdict.kind === 'drop') continue;
        if (verdict.kind === 'steal') {
          pool.remove(verdict.id);
          steals += 1;
        }
        id += 1;
        pool.commit(id, 1000 + id, priority);
        plays += 1;
      }
    }
    expect(plays).toBe(64);
    expect(steals).toBe(48);
    expect(pool.size()).toBe(16);
  });

  it('a descending batch gives 16 plays', () => {
    const pool = new VoicePool();
    let plays = 0;
    let id = 0;
    for (let block = 3; block >= 0; block--) {
      for (let i = 0; i < 64; i++) {
        const priority = block as Priority;
        const verdict = pool.admit(priority);
        if (verdict.kind !== 'ok') continue;
        id += 1;
        pool.commit(id, 1000 + id, priority);
        plays += 1;
      }
    }
    expect(plays).toBe(16);
  });
});
