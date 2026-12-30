import { randomUUID, randomInt } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { setTimeout as delay } from 'node:timers/promises';
import { Keyboard } from '@maxhub/max-bot-api';
import { CHANNEL_URL, config } from '../config.js';
import { withWishPlayer } from '../database/db.js';

const { messages: m, cards } = JSON.parse(readFileSync(new URL('./catalog.json', import.meta.url)));
const total = cards.length - 1;
const images = new Map();
const button = Keyboard.button.callback;
const keyboard = Keyboard.inlineKeyboard;

function newOffer(opened) {
  const pool = cards.slice(1).map(c => c.id).filter(id =>
    !opened.includes(id) && (opened.length || id <= 18 || id >= 31));
  const ids = [];
  while (pool.length && ids.length < 3) {
    ids.push(pool.splice(randomInt(pool.length), 1)[0]);
  }
  return { token: randomUUID(), ids };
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
  p.offer ??= newOffer(p.opened);
  const { ids, token } = p.offer;
  const keys = keyboard([ids.map((_, i) => button(m.choice[i], 'wish:pick:' + token + ':' + i))]);
  if (ids.length < 3) {
    return ctx.reply('Осталось открыть последние подарки!', { attachments: [keys] });
  }
  if (greeting) return photo(ctx, 0, greeting, keys);
  return ctx.reply('🧸 Ещё одно желание? Выберите коробочку!\nОткрыто ' + p.opened.length + ' из ' + total,
    { attachments: [keys] });
}

function result(ctx, p, id, token) {
  const done = p.opened.length === total;
  const [forward, invite, more, channel] = m.buttons;
  const keys = keyboard([
    [button(forward, 'wish:send:' + token)],
    [button(invite, 'wish:invite')],
    [done ? restart(p) : button(more, 'wish:more')],
    [Keyboard.button.link(channel, CHANNEL_URL)],
  ]);
  // Случайный UUID показа сохраняется в истории и при повторном нажатии.
  const variants = cards[id].captions;
  const caption = variants[parseInt(token.slice(0, 8), 16) % variants.length];
  return photo(ctx, id, done ? caption + '\n\n' + m.end : caption, keys);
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
  const [, action, token, index] = data.split(':');
  return play(ctx, async (p, draws) => {
    if (action === 'invite') {
      const name = (ctx.botInfo?.username || config.botUsername || (await ctx.api.getMyInfo()).username)?.replace(/^@/, '');
      if (!name) throw new Error('BOT_USERNAME');
      return ctx.reply(m.invite.replace('{BOT_URL}', 'https://max.ru/' + name + '?start=gift2027'));
    }
    if (action === 'reset' && token === String(p.round_no) && p.opened.length === total) {
      p.round_no++;
      p.opened = [];
      return show(ctx, p, m.start);
    }
    if (action === 'pick' || action === 'send') {
      const previous = await draws.lookup(token);
      if (previous && action === 'send') {
        await ctx.reply('Перешлите следующую открытку тому, кого хотите порадовать 💌');
        return photo(ctx, previous);
      }
      if (previous) return result(ctx, p, previous, token);
      if (action === 'pick' && p.offer && token === p.offer.token && /^[012]$/.test(index)) {
        const id = p.offer.ids[index];
        if (id) {
          await draws.record(token, id);
          p.opened.push(id);
          p.offer = null;
          // Запись и прогресс фиксируются только после успешной отправки.
          return result(ctx, p, id, token);
        }
      }
    }
    return show(ctx, p);
  });
}
