import { Keyboard } from '@maxhub/max-bot-api';
import { ADMIN_IDS } from '../config.js';
import {
  addFortuneEvent,
  getUserFortuneHistory,
  claimPrize,
  addFortunePrize,
  listFortunePrizes,
} from '../database/db.js';

function adminGuard(userId) {
  return ADMIN_IDS.includes(String(userId));
}

// Акция действует до этой даты (UTC) — общая с Telegram-версией
const FORTUNE_UNTIL = new Date('2027-01-15T20:59:59Z'); // 23:59 МСК

// Шансы (из 100)
const SILVER_CHANCE = 10; // roll < 11 && roll > 0 → silver, roll === 0 → gold

// ── Пулы текстов ──────────────────────────────────────────────────

const BRONZE_FORTUNES = [
  'В новом году один из твоих воспитанников удивит тебя так, что ты поймёшь: не зря выбрала эту профессию',
  'Январь подарит тебе занятие, после которого дети не захотят уходить домой',
  'В феврале ты найдёшь подход к самому «сложному» ребёнку в группе — и всё встанет на своё место',
  'Этой весной ты придумаешь игру, которую потом перепишут в методичку',
  'В 2027 году твоя группа станет самой дружной — и ты будешь точно знать почему',
  'Апрель принесёт тебе неожиданную благодарность от того, от кого совсем не ждала',
  'Новый год подарит тебе коллегу, которая станет настоящей подругой и соратником',
  'Январские каникулы зарядят тебя вдохновением на весь год вперёд',
  'Этой осенью воспитанники удивят тебя на празднике так, что ты не сможешь сдержать улыбку',
  'В 2027 году появится момент, когда ты отчётливо почувствуешь: твоя работа меняет жизни',
  'Весной в твою группу придёт ребёнок, который раскроется именно под твоим руководством',
  'Новый год принесёт тебе больше лёгкости в планировании — идеи начнут приходить сами',
  'В марте дети сделают поделку, которую ты сохранишь на память о самом тёплом занятии',
  'В 2027 году твоя работа будет замечена там, где ты этого совсем не ожидала',
  'Февраль подарит тебе утро, когда все дети придут в отличном настроении — сразу и без уговоров',
  'В этом году ты найдёшь метод, который сделает утренний круг любимым временем дня для группы',
  'Новый год принесёт тебе занятие по развитию речи, после которого дети заговорят наперебой',
  'В мае ты проведёшь праздник, который родители будут вспоминать ещё очень долго',
  'Звёзды обещают: в 2027 году к тебе придёт вдохновение именно в тот момент, когда оно нужнее всего',
  'В этом году один рисунок из твоей группы заставит тебя остановиться и просто смотреть',
  'Январь принесёт тебе идею, которая превратит обычную прогулку в настоящее приключение',
  'В 2027 году твои воспитанники освоят что-то, во что ты почти не верила — а они смогут',
  'Этой зимой найдётся книга, которая станет любимой для всей группы до конца года',
  'Новый год обещает: будет день, когда в группе воцарится та самая тишина — не пустая, а творческая',
  'В 2027 году ты напишешь или расскажешь что-то о своей работе, и это найдёт отклик у коллег',
  'Этой весной родители сами попросят тебя поделиться секретом — как ты это делаешь?',
  'В новом году появится традиция в твоей группе, которую дети будут помнить спустя годы',
  'Звёзды говорят: в 2027 году один день на работе станет твоим любимым воспоминанием за год',
  'В этом году твоё терпение окажется бесконечным — и дети почувствуют в тебе настоящую опору',
  'Новый год принесёт тебе момент, когда ребёнок скажет что-то настолько мудрое, что ты запишешь',
];

const SILVER_FORTUNES = [
  '✨ Тебе досталось особое предсказание!\n\nЗвёзды выбрали тебя не случайно. В 2027 году в твоей группе произойдёт что-то по-настоящему волшебное — и именно ты станешь автором этого момента',
  '✨ Редкое звёздное предсказание!\n\nВ 2027 году к тебе придёт признание: коллеги, родители или дети скажут тебе слова, которые ты будешь помнить всю жизнь',
  '✨ Особое предсказание специально для тебя!\n\nВ этом году ты создашь что-то, что выйдет далеко за стены группы — идею, материал или праздник, который захотят повторить другие',
  '✨ Звёздное предсказание!\n\nВ 2027 году к тебе придёт воспитанник, который удивит тебя больше всех остальных — и заставит увидеть профессию совершенно по-новому',
  '✨ Тебе повезло — редкое предсказание!\n\nВ 2027 году твоя группа станет примером для других: то, что ты придумала и воплотила, заметят и оценят по достоинству',
];

const GOLD_FORTUNE =
  '🏆 Невероятно! Тебе выпало золотое предсказание!\n\n' +
  'Звёзды выбрали именно тебя из всех.\n\n' +
  '2027 год будет для тебя особенным — наполненным новыми идеями, признанием и радостью от любимой работы.\n\n' +
  'А в знак этого мы дарим тебе 30 дней доступа в закрытый канал «Кладовая педагога» 🎁\n\n' +
  'Там тебя ждут готовые сценарии, занятия, игры и методические материалы для работы с дошколятами.';

// ── Утилиты ───────────────────────────────────────────────────────

function drawLevel() {
  const roll = Math.floor(Math.random() * 100);
  if (roll === 0) return 'gold';
  if (roll < SILVER_CHANCE + 1) return 'silver';
  return 'bronze';
}

function pickFortune(pool, history) {
  let available = pool.filter((t) => !history.includes(t));
  if (available.length === 0) available = pool; // все показаны — начинаем заново
  return available[Math.floor(Math.random() * available.length)];
}

function isClosed() {
  return new Date() > FORTUNE_UNTIL;
}

const LEVEL_EMOJI = { gold: '🥇', silver: '🥈', bronze: '🥉' };
const LEVEL_NAME = { gold: 'Золотое', silver: 'Серебряное', bronze: 'Бронзовое' };

function cookiesKeyboard() {
  return Keyboard.inlineKeyboard([
    [
      Keyboard.button.callback('🥠 Печенька 1', 'fortune:1'),
      Keyboard.button.callback('🍫 Печенька 2', 'fortune:2'),
      Keyboard.button.callback('⭐ Печенька 3', 'fortune:3'),
    ],
  ]);
}

// ── Handlers ──────────────────────────────────────────────────────

export async function handleFortuneStart(ctx) {
  if (isClosed()) {
    await ctx.reply('🎄 Акция новогодних предсказаний завершена. Возвращайся в следующем году!');
    return;
  }

  const userId = ctx.user?.user_id;
  await addFortuneEvent(userId, 'open', null, null, 'max').catch(() => {});

  await ctx.reply(
    '🎄 С Новым годом, коллега!\n\n' +
      'Я испёк для тебя волшебные предсказания — специально для воспитателей!\n\n' +
      'Выбери печеньку, и узнаешь, что ждёт тебя в 2027 году:',
    { attachments: [cookiesKeyboard()] },
  );
}

export async function handleFortuneChoice(ctx) {
  if (isClosed()) {
    await ctx.reply('🎄 Акция завершена.');
    return;
  }

  const userId = ctx.user?.user_id;
  const level = drawLevel();

  // Получаем историю показанных предсказаний
  const history = await getUserFortuneHistory(userId);

  let messageText;
  let prizeText = '';

  if (level === 'gold') {
    // 40% шанс получить код — выдача случайная, не каждому
    if (Math.random() < 0.4) {
      const prize = await claimPrize('gold', userId);
      if (prize) {
        prizeText =
          `\n\n🔑 Твой персональный код:\n\`${prize.code}\`\n\n` +
          `Отправь этот код боту «Кладовой педагога» в Max — и получишь 30 дней доступа.\n` +
          `⏰ Код действует до 30.12.2027. Только для тебя, 1 использование.`;
      }
    }
    messageText = GOLD_FORTUNE + prizeText;
  }

  if (level === 'silver') {
    // 25% шанс получить промокод — выдача случайная
    if (Math.random() < 0.25) {
      const prize = await claimPrize('silver', userId);
      if (prize) {
        prizeText = `\n\n🎁 Твой промокод на скидку 50% на сайте:\n\`${prize.code}\``;
      }
    }
    messageText = pickFortune(SILVER_FORTUNES, history) + prizeText;
  }

  if (level === 'bronze') {
    messageText = pickFortune(BRONZE_FORTUNES, history);
  }

  await addFortuneEvent(userId, 'draw', level, messageText, 'max').catch(() => {});

  const againKeyboard = Keyboard.inlineKeyboard([
    [Keyboard.button.callback('🥠 Открыть ещё одну', 'fortune_again')],
  ]);

  await ctx.reply(
    `${LEVEL_EMOJI[level]} ${LEVEL_NAME[level]} предсказание:\n\n${messageText}`,
    { attachments: [againKeyboard], format: 'markdown' },
  );
}

export async function handleFortuneAgain(ctx) {
  if (isClosed()) {
    await ctx.reply('🎄 Акция завершена.');
    return;
  }

  await ctx.reply('🥠 Свежая партия! Выбери печеньку:', { attachments: [cookiesKeyboard()] });
}

// ── Админ-команды для управления кодами ───────────────────────────

export async function handleAddPrize(ctx) {
  const userId = ctx.user?.user_id;
  if (!adminGuard(userId)) return;

  // Формат: /addprize gold KP-XBSH-RSFM [2027-12-30]
  //      или /addprize silver ПОЗДРАВЛЕНИЕ27 [2027-01-17]
  const parts = (ctx.message?.body?.text || '').trim().split(/\s+/);
  if (parts.length < 3) {
    await ctx.reply(
      '❌ Формат: /addprize <тип> <код> [дата]\n\n' +
        'Типы: gold (доступ в канал), silver (промокод скидки)\n' +
        'Примеры:\n' +
        '/addprize gold KP-XBSH-RSFM 2027-12-30\n' +
        '/addprize silver ПОЗДРАВЛЕНИЕ27 2027-01-17',
    );
    return;
  }

  const [, type, code, expiresAt] = parts;
  if (!['gold', 'silver'].includes(type)) {
    await ctx.reply('❌ Тип должен быть gold или silver');
    return;
  }

  await addFortunePrize(type, code, expiresAt || null);
  await ctx.reply(`✅ Код добавлен:\nТип: ${type}\nКод: ${code}${expiresAt ? `\nДо: ${expiresAt}` : ''}`);
}

export async function handleListPrizes(ctx) {
  const userId = ctx.user?.user_id;
  if (!adminGuard(userId)) return;

  const prizes = await listFortunePrizes();
  if (!prizes.length) {
    await ctx.reply('📦 Призовых кодов нет.');
    return;
  }

  const lines = prizes.map((p) => {
    const status = p.used_by ? `❌ выдан (userId: ${p.used_by})` : '✅ свободен';
    const until = p.expires_at ? ` (до ${new Date(p.expires_at).toISOString().slice(0, 10)})` : '';
    return `${p.prize_type === 'gold' ? '🥇' : '🥈'} ${p.code} — ${status}${until}`;
  });

  await ctx.reply(`📦 Призовые коды (${prizes.length}):\n\n${lines.join('\n')}`);
}
