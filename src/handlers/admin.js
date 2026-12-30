import { Keyboard } from '@maxhub/max-bot-api';
import { getWishStats, getAdminStats, getRecentGenerations, getAllUserIds } from '../database/db.js';
import { ADMIN_IDS, CONTENT_TYPE_LABELS } from '../config.js';
import { exitKeyboard } from '../utils/keyboard.js';

function adminGuard(userId) {
  return ADMIN_IDS.includes(String(userId));
}

function analyticsKeyboard() {
  return Keyboard.inlineKeyboard([
    [Keyboard.button.callback('🎄 Статистика предсказаний', 'admin:wishes')],
    [Keyboard.button.callback('📋 Последние запросы', 'admin:logs:0')],
    [Keyboard.button.callback('🔙 Главное меню', 'cmd:start')],
  ]);
}

function logsKeyboard(offset) {
  const buttons = [];
  if (offset > 0) {
    buttons.push(Keyboard.button.callback('◀️ Предыдущие', `admin:logs:${offset - 20}`));
  }
  buttons.push(Keyboard.button.callback('▶️ Следующие', `admin:logs:${offset + 20}`));
  return Keyboard.inlineKeyboard([
    buttons,
    [Keyboard.button.callback('📈 Статистика', 'admin:stats')],
    [Keyboard.button.callback('🔙 Главное меню', 'cmd:start')],
  ]);
}

export async function handleAnalytics(ctx) {
  const userId = ctx.user?.user_id;

  if (!adminGuard(userId)) {
    await ctx.reply(`⛔ Нет доступа. Ваш ID: ${userId}`);
    return;
  }

  await sendAnalytics(ctx);
}

export async function sendAnalytics(ctx) {
  if (!adminGuard(ctx.user?.user_id)) return;
  const stats = await getAdminStats();

  const tierLines = stats.byTier.map(
    (row) => `  • ${row.tier}: ${row.cnt}`,
  ).join('\n');

  const typeLines = stats.genByType.map(
    (row) => `  • ${CONTENT_TYPE_LABELS[row.content_type] ?? row.content_type}: ${row.cnt}`,
  ).join('\n') || '  нет данных';

  const text =
    `📈 *Аналитика MAX-бота*\n\n` +
    `👥 Пользователей всего: ${stats.totalUsers}\n` +
    `По тарифам:\n${tierLines || '  нет данных'}\n\n` +
    `⚡ Генераций сегодня: ${stats.genToday}\n` +
    `📅 Генераций в этом месяце: ${stats.genMonth}\n` +
    `По типам (месяц):\n${typeLines}`;

  await ctx.reply(text, { attachments: [analyticsKeyboard()], format: 'markdown' });
}

export async function handleWishStats(ctx) {
  if (!adminGuard(ctx.user?.user_id) || ctx.message?.recipient?.chat_type !== 'dialog') return;
  const s = await getWishStats();
  const ratio = (n, d) => (Number(d) ? n / d : 0).toLocaleString('ru-RU', { maximumFractionDigits: 1 });
  const c = s.clicks;
  const text = [
    '🎄 Лавка чудес • 2027',
    'За всё время в MAX',
    '',
    '👋 Посетили лавку — ' + s.visitors,
    '👥 Открыли хотя бы один подарок — ' + s.participants,
    '🎁 Открыто подарков — ' + s.draws,
    'В среднем на участника — ' + ratio(s.draws, s.participants),
    'Сегодня открыто (МСК) — ' + s.today,
    '',
    'Предсказания',
    '🥇 Золотые — ' + s.gold,
    '🥈 Серебряные — ' + s.silver,
    '🥉 Бронзовые — ' + s.bronze,
    ...(Number(s.legacy) ? ['До введения уровней — ' + s.legacy] : []),
    '',
    '🎟 Коды выданы в MAX',
    'Доступ в «Кладовую» — ' + s.gold_won,
    'Скидка 50% — ' + s.silver_won,
    'Остаток действующих кодов (MAX и Telegram)',
    '🥇 ' + s.gold_left + '  ·  🥈 ' + s.silver_left,
    '',
    '💌 По приглашению',
    'Входов — ' + s.invite_visits + ', человек — ' + s.invited,
    'Из них открыли подарок — ' + s.invited_players,
    'Доля среди участников — ' + ratio(100 * s.invited_players, s.participants) + '%',
    '',
    '📊 Нажатия' + (s.since ? ' с ' + s.since + ' МСК' : ' после обновления'),
    'Коробочки 1 / 2 / 3 — ' + [c.box0, c.box1, c.box2].map(n => n ?? 0).join(' / '),
    'Переслать открытку — ' + (c.send ?? 0),
    'Предложить выбрать сюрприз — ' + (c.invite ?? 0),
    'Запросить ссылку на канал — ' + (c.channel ?? 0),
    'Открыть ещё — ' + (c.more ?? 0),
    'Перемешать подарки — ' + (c.reset ?? 0),
    '',
    'MAX не подтверждает пересылку или подписку.',
  ].join('\n');
  await ctx.reply(text, { attachments: [Keyboard.inlineKeyboard([
    [Keyboard.button.callback('🔄 Обновить', 'admin:wishes')],
    [Keyboard.button.callback('📈 Общая статистика', 'admin:stats')],
  ])] });
}

export async function handleAdminLogs(ctx, offset) {
  const userId = ctx.user?.user_id;
  if (!adminGuard(userId)) return;

  const rows = await getRecentGenerations(offset, 20);

  if (rows.length === 0) {
    await ctx.reply('Нет данных для отображения.', { attachments: [exitKeyboard()] });
    return;
  }

  const lines = rows.map((r, i) => {
    const date = new Date(r.created_at).toLocaleString('ru-RU', { timeZone: 'Europe/Moscow' });
    const type = CONTENT_TYPE_LABELS[r.content_type] ?? r.content_type;
    const desc = r.description ? `\n    💬 ${r.description}` : '';
    return `${offset + i + 1}. [${date}] user ${r.user_id} (${r.tier ?? '?'}) — ${type}${desc}`;
  });

  const text = `📋 *Запросы #${offset + 1}–${offset + rows.length}*\n\n` + lines.join('\n');

  // Разбиваем если > 3800 символов
  if (text.length <= 3800) {
    await ctx.reply(text, { attachments: [logsKeyboard(offset)], format: 'markdown' });
  } else {
    const chunks = splitText(text, 3800);
    for (let i = 0; i < chunks.length - 1; i++) {
      await ctx.reply(chunks[i], { format: 'markdown' });
    }
    await ctx.reply(chunks[chunks.length - 1], { attachments: [logsKeyboard(offset)], format: 'markdown' });
  }
}

const BROADCAST_TEXT =
  `📢 Если ссылка-приглашение в закрытую группу перестала работать (например, из-за смены месяца) — нажмите кнопку ниже, чтобы получить актуальную.`;

function broadcastKeyboard() {
  return Keyboard.inlineKeyboard([
    [Keyboard.button.callback('🔄 Запросить новую ссылку', 'cmd:group_link')],
  ]);
}

/**
 * Рассылает всем пользователям сообщение о том, что делать при нерабочей ссылке.
 * Команда /broadcast_group_link — только для администраторов.
 */
export async function handleBroadcastGroupLink(ctx) {
  const userId = ctx.user?.user_id;
  if (!adminGuard(userId)) return;

  const userIds = await getAllUserIds();
  await ctx.reply(`⏳ Рассылка запущена для ${userIds.length} пользователей...`);

  let sent = 0;
  let failed = 0;

  for (const id of userIds) {
    try {
      await ctx.api.sendMessageToUser(id, BROADCAST_TEXT, { attachments: [broadcastKeyboard()] });
      sent++;
    } catch (err) {
      failed++;
    }
    // Пауза, чтобы не упереться в rate limit MAX API
    await new Promise((r) => setTimeout(r, 200));
  }

  await ctx.reply(`✅ Рассылка завершена. Доставлено: ${sent}, не доставлено: ${failed}.`);
}

function splitText(text, maxLen) {
  const chunks = [];
  let current = '';
  for (const line of text.split('\n')) {
    if ((current + '\n' + line).length > maxLen) {
      chunks.push(current);
      current = line;
    } else {
      current = current ? current + '\n' + line : line;
    }
  }
  if (current) chunks.push(current);
  return chunks;
}
