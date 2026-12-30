import { randomInt } from 'node:crypto';

// 10 000 равновероятных исходов. Уровень сюрприза не зависит от рисунка открытки.
export function drawReward(roll = randomInt(10000)) {
  if (roll < 100) return { level: 'gold', award: roll < 40 };
  if (roll < 1100) return { level: 'silver', award: roll < 350 };
  return { level: 'bronze', award: false };
}

export function rewardText({ level, code, until }) {
  if (level !== 'gold' && level !== 'silver') return '';
  const gold = level === 'gold';
  const wish = gold
    ? '🥇 Вам досталась золотая снежинка! Пусть в этом году сбудется даже то, о чём вы пока мечтаете шёпотом.'
    : '🥈 На ладошку к вам упала серебряная снежинка! Пусть каждый день найдётся повод улыбнуться.';
  if (!code) return wish;
  const gift = gold
    ? '🎁 Вам в подарок 30 дней доступа в «Кладовую педагога»! Отправьте этот код боту «Кладовой педагога» в MAX'
    : '🎁 Ваш промокод на скидку 50% на сайте';
  return [wish, gift, code, until && 'Действует до ' + until].filter(Boolean).join('\n');
}
