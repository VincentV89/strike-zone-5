// HUD copy: every string that reaches the DOM from this unit (decision D-HUD-10; amendments
// AM-NFR-HN-2 and AM-SDD-HN-7; requirements SEC-HN-02 and SEC-HN-05).
//
// HUD_COPY holds scalar strings only, printable ASCII. The three lookups are `switch` functions
// with a closed default, never a keyed table: a frozen plain object returns Object for the key
// 'constructor' and an object for '__proto__' (rule untrusted-ids-never-index-plain-objects).
// Their parameters are typed as the wide input type, so the default clause is reachable by the
// type system as well as by tests. The weapon ids are the real ids of the weapons unit; hud has no
// edge to weapons, so a test in this directory guards drift (hud-copy.test.ts).
//
// The key letter in reloadPrompt copies the RD-1 binding. If RD-1 changes, this string changes
// with it (risk RR-HUD-2, no cross-unit test because hud has no edge to input).

export const HUD_COPY = Object.freeze({
  region: 'Heads-up display',
  time: 'Time',
  enemies: 'Enemies left',
  kills: 'Kills',
  health: 'Health',
  armor: 'Armor',
  lowHealth: 'LOW HEALTH',
  reloading: 'Reloading',
  reloadPrompt: 'Reload (R)',
  noAmmo: 'No ammunition',
  scoped: 'Scoped',
  headshot: 'Headshot',
  noWeapon: 'No weapon',
  weaponAssaultRifle: 'Assault Rifle',
  weaponPistol: 'Pistol',
  weaponSniper: 'Sniper Rifle',
  weaponUnknown: 'Weapon',
  slotRifle: 'Rifle',
  slotPistol: 'Pistol',
  slotSniper: 'Sniper',
  announceLowHealth: 'Low health',
  announceLastEnemy: 'One enemy left',
  announceMagazineEmpty: 'Magazine empty',
  announceNoAmmunition: 'No ammunition',
} as const);

/** Display name of a weapon id. Any other value gives the closed default. */
export function weaponLabel(id: string): string {
  switch (id) {
    case 'assault-rifle':
      return HUD_COPY.weaponAssaultRifle;
    case 'pistol':
      return HUD_COPY.weaponPistol;
    case 'sniper':
      return HUD_COPY.weaponSniper;
    default:
      return HUD_COPY.weaponUnknown;
  }
}

/** Short name of a weapon slot (1, 2, 3). Any other value gives the empty string. */
export function slotLabel(slot: number): string {
  switch (slot) {
    case 1:
      return HUD_COPY.slotRifle;
    case 2:
      return HUD_COPY.slotPistol;
    case 3:
      return HUD_COPY.slotSniper;
    default:
      return '';
  }
}

/** Sentence of an announcement key. null and any other value give the empty string. */
export function announcementText(key: string | null): string {
  switch (key) {
    case 'low-health':
      return HUD_COPY.announceLowHealth;
    case 'last-enemy':
      return HUD_COPY.announceLastEnemy;
    case 'magazine-empty':
      return HUD_COPY.announceMagazineEmpty;
    case 'no-ammunition':
      return HUD_COPY.announceNoAmmunition;
    default:
      return '';
  }
}
