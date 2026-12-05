// The one copy table of the unit (HX-D8, IN-HX-4). No word is a technical term, an error code or a
// name from another product. Visible text is built only from these words, ASCII digits for bot
// ordinals and the closed actor labels; an id from outside is never echoed (SD-HX-6).

export interface HudExtraCopy {
  readonly radar: string;
  readonly killFeed: string;
  readonly damageDirection: string;
  readonly you: string;
  readonly bot: string;
  readonly enemy: string;
  readonly eliminated: string;
  readonly headshot: string;
}

export const HUD_EXTRA_COPY: HudExtraCopy = Object.freeze({
  radar: 'Radar',
  killFeed: 'Kill feed',
  damageDirection: 'Damage direction',
  you: 'You',
  bot: 'Bot',
  enemy: 'Enemy',
  eliminated: 'eliminated',
  headshot: 'Headshot',
});
