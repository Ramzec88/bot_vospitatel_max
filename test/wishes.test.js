import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Bot } from '@maxhub/max-bot-api';
import { randomInt } from 'node:crypto';
import pg from 'pg';

test('Лавка чудес — от входа до нового круга', { skip: !process.env.TEST_DATABASE_URL }, async t => {
  // Тесты с кодами всегда работают в отдельной схеме без реальных призов.
  const root = new pg.Client({ connectionString: process.env.TEST_DATABASE_URL });
  await root.connect();
  const schema = 'wishes_test_' + randomInt(1000000000);
  await root.query('CREATE SCHEMA ' + schema);
  t.after(async () => {
    await root.query('DROP SCHEMA ' + schema + ' CASCADE');
    await root.end();
  });
  const url = new URL(process.env.TEST_DATABASE_URL);
  url.searchParams.set('options', '-c search_path=' + schema);
  process.env.DATABASE_URL = url.href;
  process.env.ADMIN_IDS = '456';
  t.mock.method(Date, 'now', () => Date.parse('2026-12-31T12:00:00Z'));
  const { initDatabase, withWishPlayer, addFortunePrize } = await import('../src/database/db.js');
  const { handleBotStarted, handleStartCommand } = await import('../src/handlers/start.js');
  const { handleCallback } = await import('../src/handlers/generate.js');
  await initDatabase();
  const db = new pg.Client({ connectionString: process.env.DATABASE_URL });
  await db.connect();
  t.after(() => db.end());
  const user = -randomInt(1000000, 1000000000);
  const log = [];
  const api = new Bot('test').api;
  // Перехватываем HTTP после сериализации запроса библиотекой MAX.
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    const path = new URL(url).pathname;
    if (path === '/uploads') return Response.json({ url: 'https://example.invalid/photo' });
    if (path === '/photo') {
      const file = options.body.get('data');
      const bytes = await new Request(url, options).arrayBuffer();
      assert.ok(bytes.byteLength > 10000);
      return Response.json({ photos: { '1': { token: file.name } } });
    }
    assert.equal(path, '/messages');
    const { text, attachments = [] } = JSON.parse(options.body);
    const image = attachments.find(a => a.type === 'image');
    const keys = attachments.find(a => a.type === 'inline_keyboard');
    log.push({ text, image: image?.payload.photos['1'].token, buttons: keys?.payload.buttons.flat() });
    return Response.json({ message: {} });
  });
  const ctx = {
    user: { user_id: user }, startPayload: 'fortune', botInfo: { username: 'test_bot' },
    api,
    async answerOnCallback() {},
    async reply(text, { attachments = [] } = {}) {
      if (this.fail) { this.fail = false; throw new Error('offline'); }
      return api.sendMessageToChat(123, text, { attachments });
    },
  };
  const last = () => log.at(-1);
  const click = b => handleCallback({ ...ctx, callback: { payload: b.payload } });
  const state = async () => (await db.query('SELECT * FROM max_wishes_2027 WHERE user_id=$1', [user])).rows[0];
  const { handleWishStats, handleAnalytics } = await import('../src/handlers/admin.js');
  const { getWishStats } = await import('../src/database/db.js');
  const admin = { ...ctx, user: { user_id: 456 }, message: { recipient: { chat_type: 'dialog' } } };
  await handleWishStats(admin);
  assert.match(last().text, /В среднем на участника — 0/);
  assert.doesNotMatch(last().text, /NaN|Infinity/);
  await handleBotStarted(ctx);
  assert.equal(last().image, '00.jpg');
  assert.match(last().text, /А теперь ваша очередь!/);
  const original = last().buttons;
  const ids = (await state()).offer.choices.map(c => c.id);
  assert.equal(new Set(ids).size, 3);
  assert.ok(ids.every(id => id <= 18 || id >= 31));
  await handleStartCommand({ ...ctx, message: { body: { text: '/start fortune' } } });
  assert.deepEqual(last().buttons, original);
  ctx.fail = true;
  await click(original[1]);
  ctx.fail = false;
  assert.match(last().text, /сугробе/);
  assert.deepEqual((await state()).opened, []);
  await Promise.all([click(original[1]), click(original[1])]);
  const first = last();
  assert.equal(first.image, String(ids[1]).padStart(2,'0') + '.jpg');
  assert.equal(first.image, log.at(-2).image);
  assert.deepEqual((await state()).opened, [ids[1]]);
  assert.equal(first.text, log.at(-2).text);
  assert.ok(first.text.length > 10);
  await click(first.buttons[0]);
  assert.match(log.at(-2).text, /Перешлите/);
  assert.deepEqual(last(), { text: '', image: first.image, buttons: undefined });
  assert.equal(first.buttons[1].text, '🎁 Предложить выбрать сюрприз');
  const beforeInvite = log.length;
  await click(first.buttons[1]);
  assert.equal(log.length, beforeInvite + 2);
  assert.equal(log.at(-2).text, 'Перешлите следующее сообщение тому, кому хотите подарить сюрприз.');
  assert.doesNotMatch(last().text, /Перешлите/);
  assert.match(last().text, /выберите одну из трёх коробочек/);
  assert.match(last().text, /https:\/\/max.ru\/test_bot\?start=gift2027/);
  await handleBotStarted({ ...ctx, user: { user_id: -user }, startPayload: 'gift2027' });
  assert.match(last().text, /О вас вспомнили/);
  await handleCallback({ ...ctx, user: { user_id: -user }, callback: { payload: last().buttons[0].payload } });
  assert.deepEqual((await state()).opened, [ids[1]]);
  const channel = { ...ctx, callback: { payload: first.buttons[3].payload, callback_id: 'same' } };
  await handleCallback(channel);
  await handleCallback(channel);
  assert.equal(last().buttons[0].url, 'https://max.ru/channel_vospitatel_mishka_max');
  const stats = await getWishStats();
  assert.equal(stats.draws, '2');
  assert.equal(stats.today, '2');
  assert.equal(stats.participants, '2');
  assert.equal(stats.visitors, '2');
  assert.deepEqual(stats.clicks, { box0: 1, box1: 3, channel: 1, invite: 1, send: 1 });
  await handleAnalytics(admin);
  const callback = { payload: last().buttons[0].payload };
  assert.equal(callback.payload, 'admin:wishes');
  const beforeStats = log.length;
  await handleCallback({ ...admin, callback, user: { user_id: 123 } });
  await handleCallback({ ...admin, callback, message: { recipient: { chat_type: 'chat' } } });
  assert.equal(log.length, beforeStats);
  await handleCallback({ ...admin, callback });
  assert.match(last().text, /Доля среди участников — 50%/);
  assert.equal(last().buttons[0].payload, 'admin:wishes');
  const seen = new Set([first.image]);
  for (let left = 34; left; left--) {
    await click(first.buttons[2]);
    assert.equal(last().text, '🧸 Ещё одно желание? Выберите коробочку!');
    assert.equal(last().buttons.length, 3);
    // Принудительно выбираем следующую недостающую карточку для проверки финала.
    const { offer, opened } = await state();
    const id = Array.from({ length: 35 }, (_, i) => i + 1).find(i => !opened.includes(i));
    offer.choices[2] = { id, level: id >= 31 ? 'gold' : 'bronze', award: false };
    await db.query('UPDATE max_wishes_2027 SET offer=$1 WHERE user_id=$2', [offer, user]);
    await click(last().buttons.at(-1));
    seen.add(last().image);
  }
  assert.equal(seen.size, 35);
  assert.match(last().text, /Все 35/);
  await click(last().buttons[2]);
  assert.equal((await state()).round_no, 2);
  await click(original[1]);
  assert.equal(last().image, first.image);
  assert.equal(last().text, first.text);
  assert.deepEqual((await state()).opened, []);
  await click({ payload: 'fortune:2' });
  assert.equal(last().image, '00.jpg');
  const player = user - 2000000000;
  const win = (level, token, card, uid = player) => withWishPlayer(uid, async (p, draws) => {
    await draws.record(token, card, { level, award: true });
  });
  const lookup = async token => {
    let result;
    await withWishPlayer(player, async (_, draws) => { result = await draws.lookup(token); });
    return result;
  };
  await addFortunePrize('gold', 'OLD', '2000-01-01');
  await win('gold', 'empty', 31);
  assert.equal((await lookup('empty')).code, null);
  for (const level of ['gold', 'silver']) {
    await addFortunePrize(level, level + '-1');
    await addFortunePrize(level, level + '-2');
  }
  await assert.rejects(withWishPlayer(player, async (_, draws) => {
    await draws.record('failed', 32, { level: 'gold', award: true });
    throw new Error('offline');
  }), /offline/);
  assert.equal(await lookup('failed'), undefined);
  await win('gold', 'first', 32);
  await win('silver', 'second', 7);
  assert.equal((await lookup('first')).code, 'gold-1');
  assert.equal((await lookup('second')).code, 'silver-1');
  await withWishPlayer(player, async p => { p.round_no++; });
  await win('gold', 'third', 33);
  await win('silver', 'fourth', 8);
  assert.equal((await lookup('third')).code, null);
  assert.equal((await lookup('fourth')).code, null);
  assert.equal((await lookup('first')).code, 'gold-1');
  await Promise.all([win('gold', 'a', 31, player - 1), win('gold', 'b', 31, player - 2)]);
  const used = await db.query('SELECT code FROM fortune_prizes WHERE used_by IS NOT NULL ORDER BY code');
  assert.deepEqual(used.rows.map(r => r.code), ['gold-1', 'gold-2', 'silver-1']);
  const force = async (id, level) => {
    await click({ payload: 'wish:more' });
    const { offer } = await state();
    offer.choices[0] = { id, level, award: true };
    await db.query('UPDATE max_wishes_2027 SET offer=$1 WHERE user_id=$2', [offer, user]);
    await click(last().buttons[0]);
  };
  await force(1, 'silver');
  assert.match(last().text, /silver-2/);
  await click(last().buttons[0]);
  assert.equal(last().text, '');
  await addFortunePrize('silver', 'silver-3');
  await force(2, 'silver');
  assert.match(last().text, /🥈/);
  assert.doesNotMatch(last().text, /silver-/);
  await addFortunePrize('gold', 'gold-3');
  await force(31, 'gold');
  assert.match(last().text, /gold-3/);
  const { registerPrizeCommands } = await import('../src/handlers/fortune.js');
  const bot = new Bot('test');
  registerPrizeCommands(bot);
  const command = (text, user_id = 456, chat_type = 'dialog') => bot.handleUpdate({
    update_type: 'message_created', timestamp: Date.now(),
    message: { sender: { user_id }, recipient: { chat_id: 123, chat_type }, body: { text } },
  });
  const count = log.length;
  await command('/listprizes', 456, 'chat');
  await command('/addprize gold DENIED', 123);
  assert.equal(log.length, count);
  await command('/addprize gold TEST-G 2027-12-30\\');
  assert.match(last().text, /формате/);
  await command('/addprize gold TEST-G 2027-12-30');
  assert.match(last().text, /Код добавлен/);
  await command('/addprize silver ТЕСТ27 2027-01-17');
  assert.match(last().text, /Код добавлен/);
  await command('/addprize silver ТЕСТ27 2027-01-17');
  assert.match(last().text, /уже есть/);
  await command('/listprizes');
  assert.match(last().text, /TEST-G/);
  assert.equal(last().text.split('ТЕСТ27').length, 2);
  assert.doesNotMatch(last().text, /DENIED/);
  bot.command('wishstats', handleWishStats);
  await command('/wishstats');
  assert.doesNotMatch(last().text, /TEST-G|ТЕСТ27/);
  assert.match(last().text, /Доступ в «Кладовую» — 3/);
  assert.match(last().text, /Скидка 50% — 2/);
  assert.match(last().text, /Перемешать подарки — 1/);
  await db.query("UPDATE max_wishes_2027_draws SET level=NULL, opened_at=now()-interval '2 days' WHERE token='empty'");
  await db.query("UPDATE fortune_prizes SET expires_at=NULL WHERE code IN ('TEST-G','ТЕСТ27')");
  const final = await getWishStats();
  assert.equal(final.gold_left, '1');
  assert.equal(final.silver_left, '2');
  assert.equal(final.legacy, '1');
  assert.equal(+final.today, +final.draws - 1);
  assert.equal(+final.gold + +final.silver + +final.bronze + +final.legacy, +final.draws);
});
