import { ADMIN_IDS } from '../config.js';
import {
  addFortunePrize,
  listFortunePrizes,
} from '../database/db.js';

export function registerPrizeCommands(bot) {
  // MAX сравнивает строковый триггер со всем текстом после слеша.
  bot.command(/^addprize(?:\s|$)/, handleAddPrize);
  bot.command('listprizes', handleListPrizes);
}

function adminGuard(ctx) {
  return ctx.message?.recipient?.chat_type === 'dialog' &&
    ADMIN_IDS.includes(String(ctx.user?.user_id));
}

export async function handleAddPrize(ctx) {
  if (!adminGuard(ctx)) return;
  const parts = (ctx.message?.body?.text || '').trim().split(/\s+/);
  if (parts.length < 3 || parts.length > 4) {
    return ctx.reply('Формат команды\n/addprize gold КОД ГГГГ-ММ-ДД\n/addprize silver КОД ГГГГ-ММ-ДД');
  }

  const [, type, code, expiresAt] = parts;
  if (!['gold', 'silver'].includes(type)) {
    await ctx.reply('❌ Тип должен быть gold или silver');
    return;
  }

  if (expiresAt && (!/^\d{4}-\d{2}-\d{2}$/.test(expiresAt) ||
      !Number.isFinite(Date.parse(expiresAt)) ||
      new Date(expiresAt).toISOString().slice(0, 10) !== expiresAt)) {
    return ctx.reply('❌ Укажите дату в формате ГГГГ-ММ-ДД без дополнительных символов.');
  }
  const added = await addFortunePrize(type, code, expiresAt || null);
  if (!added) return ctx.reply('Этот код уже есть в базе. Повторно не добавлен.');
  await ctx.reply(`✅ Код добавлен:\nТип: ${type}\nКод: ${code}${expiresAt ? `\nДо: ${expiresAt}` : ''}`);
}

export async function handleListPrizes(ctx) {
  if (!adminGuard(ctx)) return;

  const prizes = await listFortunePrizes();
  if (!prizes.length) {
    await ctx.reply('📦 Призовых кодов нет. Отправьте каждую команду отдельно, заменив КОД и дату своими данными.\n\n/addprize gold КОД ГГГГ-ММ-ДД\n/addprize silver КОД ГГГГ-ММ-ДД');
    return;
  }

  const lines = prizes.map((p) => {
    const status = p.used_by ? `❌ выдан (userId: ${p.used_by})` : '✅ свободен';
    const until = p.expires_at ? ` (до ${new Date(p.expires_at).toISOString().slice(0, 10)})` : '';
    return `${p.prize_type === 'gold' ? '🥇' : '🥈'} ${p.code} — ${status}${until}`;
  });

  await ctx.reply(`📦 Призовые коды (${prizes.length}):\n\n${lines.join('\n')}`);
}
