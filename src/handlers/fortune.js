import { ADMIN_IDS } from '../config.js';
import {
  addFortunePrize,
  listFortunePrizes,
} from '../database/db.js';

function adminGuard(userId) {
  return ADMIN_IDS.includes(String(userId));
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
