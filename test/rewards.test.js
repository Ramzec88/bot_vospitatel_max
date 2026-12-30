import { test } from 'node:test';
import assert from 'node:assert/strict';
import { drawReward, rewardText } from '../src/wishes/rewards.js';

test('Все 10 000 исходов розыгрыша', () => {
  const totals = {};
  for (let i = 0; i < 10000; i++) {
    const { level, award } = drawReward(i);
    const key = level + (award ? '+' : '');
    totals[key] = (totals[key] || 0) + 1;
  }
  assert.deepEqual(totals, { 'gold+': 40, gold: 60, 'silver+': 250, silver: 750, bronze: 8900 });
});

test('Пожелание остаётся без кода, обещание подарка только с кодом', () => {
  for (const level of ['gold', 'silver']) {
    const wish = rewardText({ level });
    assert.match(wish, /снежинка/);
    assert.doesNotMatch(wish, /код|скидк|доступ/);
    const text = rewardText({ level, code: 'TEST', until: '31.12.2027' });
    assert.ok(text.startsWith(wish));
    assert.match(text, /TEST\nДействует до 31.12.2027/);
  }
  assert.equal(rewardText({ level: 'bronze' }), '');
  assert.equal(rewardText({ level: null }), '');
});

test('Золотая серия независима от обычной, в каждой нет повторов до исчерпания', async () => {
  const { newOffer, markOpened } = await import('../src/wishes/game.js');
  const p = { opened: [], round_no: 1 };
  for (const [level, count] of [['bronze', 15], ['gold', 5], ['silver', 15]]) {
    for (let i = 0; i < count; i++) {
      const { choices } = newOffer(p, () => ({ level, award: false }));
      for (const { id } of choices) {
        assert.equal(id >= 31, level === 'gold');
        assert.ok(!p.opened.includes(id));
      }
      markOpened(p, choices[0].id);
    }
  }
  assert.equal(p.opened.length, 35);
  markOpened(p, 1);
  assert.equal(p.cycle_cards.length, 6);
  assert.equal(p.opened.length, 35);
  assert.equal(p.round_no, 2);
});
