import { drawReward, rewardText } from './rewards.js';
import { randomUUID, randomInt } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { setTimeout as delay } from 'node:timers/promises';
import { Keyboard } from '@maxhub/max-bot-api';
import { CHANNEL_URL, config } from '../config.js';
import { recordWishClick, withWishPlayer } from '../database/db.js';

const { messages: m, cards } = JSON.parse(readFileSync(new URL('./catalog.json', import.meta.url)));
const total = cards.length - 1;
const images = new Map();
const button = Keyboard.button.callback;
const keyboard = Keyboard.inlineKeyboard;

// Каждый номер получает независимый шанс. В MAX уходит только UUID и номер.
export function newOffer(p, roll = drawReward, token = randomUUID()) {
  const used = p.cycle_cards ?? p.opened;
  const choices = [];
  for (const _ of m.choice) {
    const reward = roll();
    const gold = reward.level === 'gold';
    const series = cards.slice(1).map(c => c.id).filter(id => (id >= 31) === gold);
    const left = series.filter(id => !used.includes(id) && (p.opened.length || gold || id <= 18));
    const pool = left.length ? left : series;
    const fresh = pool.filter(id => !choices.some(c => c.id === id));
    const options = fresh.length ? fresh : pool;
    choices.push({ ...reward, id: options[randomInt(options.length)] });
  }
  return { token, choices };
}

export function markOpened(p, id) {
  p.cycle_cards ??= [...p.opened];
  if (p.cycle_cards.includes(id)) {
    // Номер круга входит в уникальный ключ истории. Обновляем только исчерпанную серию.
    p.round_no++;
    p.cycle_cards = p.cycle_cards.filter(card => (card >= 31) !== (id >= 31));
  }
  p.cycle_cards.push(id);
  if (!p.opened.includes(id)) p.opened.push(id);
  p.offer = null;
}

async function photo(ctx, id, caption = '', keys) {
  // Повторно используем вложение MAX, включая одновременные запросы обложки.
  if (!images.has(id)) {
    const source = fileURLToPath(new URL(cards[id].image, import.meta.url));
    images.set(id, ctx.api.uploadImage({ source, timeout: 15000 }));
  }
  const pending = images.get(id);
  try {
    // SDK сериализует тело через JSON.stringify, а ImageAttachment предоставляет toJson().
    const image = (await pending).toJson();
    for (let attempt = 0; ; attempt++) {
      try {
        return await ctx.reply(caption, { attachments: keys ? [image, keys] : [image] });
      } catch (err) {
        if (attempt >= 3 || !String(err.code ?? err.message).includes('attachment.not.ready')) throw err;
        await delay(400 * 2 ** attempt);
      }
    }
  } catch (err) {
    if (images.get(id) === pending) images.delete(id);
    throw err;
  }
}

function restart(p) {
  return button(m.restart, 'wish:reset:' + p.round_no);
}

async function show(ctx, p, greeting) {
  if (p.opened.length === total) {
    return ctx.reply(m.end, { attachments: [keyboard([[restart(p)]])] });
  }
  if (!p.offer?.choices) p.offer = newOffer(p);
  const { choices, token } = p.offer;
  const keys = keyboard([choices.map((_, i) => button(m.choice[i], 'wish:pick:' + token + ':' + i))]);
  if (greeting) return photo(ctx, 0, greeting, keys);
  return ctx.reply('🧸 Ещё одно желание? Выберите коробочку!\nСобрано ' + p.opened.length + ' из ' + total,
    { attachments: [keys] });
}

function result(ctx, p, draw, token) {
  const id = draw.card;
  const done = p.opened.length === total;
  const [forward, invite, more, channel] = m.buttons;
  const keys = keyboard([
    [button(forward, 'wish:send:' + token)],
    [button(invite, 'wish:invite')],
    [done ? restart(p) : button(more, 'wish:more')],
    [button(channel, 'wish:channel')],
  ]);
  // Случайный UUID показа сохраняется в истории и при повторном нажатии.
  const variants = cards[id].captions;
  const caption = variants[parseInt(token.slice(0, 8), 16) % variants.length];
  const text = [caption, rewardText(draw), done && m.end].filter(Boolean).join('\n\n');
  return photo(ctx, id, text, keys);
}

async function play(ctx, action) {
  const user = ctx.user?.user_id;
  if (!user) return;
  if (Date.now() > Date.parse('2027-01-15T20:59:59Z')) {
    return ctx.reply('🎄 Новогодняя лавка чудес закрылась. До следующего года!');
  }
  try {
    await withWishPlayer(user, action);
  } catch (err) {
    console.error('Ошибка лавки чудес', err.code ?? err.name);
    await ctx.reply(m.error);
  }
}

export function enterWishes(ctx, invited = false) {
  return play(ctx, p => {
    if (invited) p.invitations++;
    else p.visits++;
    return show(ctx, p, invited ? m.received : m.start);
  });
}

export async function wishCallback(ctx, data) {
  await ctx.answerOnCallback({}).catch(() => {});
  const chatType = ctx.message?.recipient?.chat_type;
  if (chatType && chatType !== 'dialog') {
    return ctx.reply('Откройте «Лавку чудес» в личном чате с Мишкой Максом 🎁');
  }
  const [, action, token, index] = data.split(':');
  const metric = action === 'pick' ? 'box' + index : action;
  if (['box0', 'box1', 'box2', 'invite', 'send', 'channel', 'more', 'reset'].includes(metric)) {
    // Отдельно от выдачи: повторный клик или ошибка доставки тоже являются нажатием.
    await recordWishClick(ctx.callback.callback_id ?? randomUUID(), metric)
      .catch(err => console.error('Статистика кнопок', err.code ?? err.name));
  }
  if (action === 'channel') {
    return ctx.reply('🧸 Мишка Макс для воспитателей', {
      attachments: [keyboard([[Keyboard.button.link('Открыть канал', CHANNEL_URL)]])],
    });
  }
  return play(ctx, async (p, draws) => {
    if (action === 'invite') {
      const name = (ctx.botInfo?.username || config.botUsername || (await ctx.api.getMyInfo()).username)?.replace(/^@/, '');
      if (!name) throw new Error('BOT_USERNAME');
      await ctx.reply(m.inviteHint);
      return ctx.reply(m.invite.replace('{BOT_URL}', 'https://max.ru/' + name + '?start=gift2027'));
    }
    if (action === 'reset' && token === String(p.round_no) && p.opened.length === total) {
      p.round_no++;
      p.opened = [];
      p.cycle_cards = [];
      return show(ctx, p, m.start);
    }
    if (action === 'pick' || action === 'send') {
      const previous = await draws.lookup(token);
      if (previous && action === 'send') {
        await ctx.reply('Перешлите следующую открытку тому, кого хотите порадовать 💌');
        return photo(ctx, previous.card);
      }
      if (previous) return result(ctx, p, previous, token);
      if (action === 'pick' && p.offer && token === p.offer.token && /^[012]$/.test(index)) {
        // Совместимость с коробочками, отправленными до запуска розыгрыша.
        const offer = p.offer.choices ? p.offer : newOffer(p, drawReward, token);
        const choice = offer.choices[index];
        if (choice) {
          markOpened(p, choice.id);
          const draw = await draws.record(token, choice.id, choice);
          // Запись и прогресс фиксируются только после успешной отправки.
          return result(ctx, p, draw, token);
        }
      }
    }
    return show(ctx, p);
  });
}
