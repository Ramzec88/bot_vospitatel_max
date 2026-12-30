import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Bot } from '@maxhub/max-bot-api';
import { randomInt } from 'node:crypto';
import pg from 'pg';

test('Лавка чудес — от входа до нового круга', { skip: !process.env.TEST_DATABASE_URL }, async t => {
  process.env.DATABASE_URL = process.env.TEST_DATABASE_URL;
  t.mock.method(Date, 'now', () => Date.parse('2026-12-31T12:00:00Z'));
  const { initDatabase } = await import('../src/database/db.js');
  const { handleBotStarted, handleStartCommand } = await import('../src/handlers/start.js');
  const { handleCallback } = await import('../src/handlers/generate.js');
  await initDatabase();
  const db = new pg.Client({ connectionString: process.env.TEST_DATABASE_URL });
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
  await handleBotStarted(ctx);
  assert.equal(last().image, '00.jpg');
  assert.match(last().text, /А теперь ваша очередь!/);
  const original = last().buttons;
  const { ids } = (await state()).offer;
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
  await click(first.buttons[1]);
  assert.match(last().text, /https:\/\/max.ru\/test_bot\?start=gift2027/);
  await handleBotStarted({ ...ctx, user: { user_id: -user }, startPayload: 'gift2027' });
  assert.match(last().text, /О вас вспомнили/);
  await handleCallback({ ...ctx, user: { user_id: -user }, callback: { payload: last().buttons[0].payload } });
  assert.deepEqual((await state()).opened, [ids[1]]);
  const seen = new Set([first.image]);
  for (let left = 34; left; left--) {
    await click(first.buttons[2]);
    assert.equal(last().buttons.length, Math.min(left, 3));
    if (left < 3) assert.equal(last().image, undefined);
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
});
