// Every "collect N" quest fits the pack the player has at that point (the opening "catch fish" used to ask
// for 6 with 3 already in a 6-slot pack, so the player stood waiting on spill).
import { describe, expect, it } from 'vitest';
import { ALL_MECHANICS, GAME_DATA, withMechanics } from '../src/data';

for (const [name, D] of [['shipped', GAME_DATA], ['all mechanics', withMechanics(GAME_DATA, ALL_MECHANICS)]] as const) {
  describe(`quest counts fit the pack (${name})`, () => {
    it('every collect quest fits the room left in the pack', () => {
      let cap = D.balance.startCapacity;
      let carried: { item: string; n: number } | null = null;
      const bad: string[] = [];
      for (const q of D.quests) {
        const g = q.goal;
        if (g.type === 'pad') {
          const def = D.pads.find((p) => p.id === g.pad);
          for (const e of def?.effects ?? []) if (e.type === 'capacity') cap += e.add;
          carried = null;
          continue;
        }
        if (g.type !== 'stat') continue;
        const m = /^(pickup|harvest)\.(\w+)$/.exec(g.stat);
        if (!m) {
          carried = null;
          continue;
        }
        const prev: { item: string; n: number } | null = carried;
        const left: number = prev && prev.item === m[2] ? prev.n : 0;
        if (g.n > cap - left) bad.push(`${q.id}: collect ${g.n} ${m[2]} with room for ${cap - left} (pack ${cap})`);
        carried = { item: m[2], n: Math.min(cap, left + g.n) };
      }
      expect(bad).toEqual([]);
    });
  });
}
