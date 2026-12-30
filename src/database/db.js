import pg from 'pg';
import { config } from '../config.js';

const { Pool } = pg;

let pool;

export async function initDatabase() {
  pool = new Pool({ connectionString: config.databaseUrl });

  // Проверяем соединение
  await pool.query('SELECT 1');

  // Создаём таблицы, если их нет
  await pool.query(`
    CREATE TABLE IF NOT EXISTS users (
      user_id BIGINT PRIMARY KEY,
      tier TEXT NOT NULL DEFAULT 'none',
      platform TEXT NOT NULL DEFAULT 'telegram',
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
  `);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS generations (
      id SERIAL PRIMARY KEY,
      user_id BIGINT NOT NULL,
      content_type TEXT NOT NULL,
      platform TEXT NOT NULL DEFAULT 'telegram',
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
  `);

  // Таблица рефералов
  await pool.query(`
    CREATE TABLE IF NOT EXISTS referrals (
      id SERIAL PRIMARY KEY,
      referrer_id BIGINT NOT NULL,
      referred_id BIGINT NOT NULL UNIQUE,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
  `);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS max_wishes_2027_clicks (
      callback_id TEXT PRIMARY KEY,
      action TEXT NOT NULL,
      clicked_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
    CREATE TABLE IF NOT EXISTS max_wishes_2027 (
      user_id BIGINT PRIMARY KEY,
      round_no INTEGER NOT NULL DEFAULT 1,
      opened INTEGER[] NOT NULL DEFAULT '{}',
      offer JSONB,
      visits INTEGER NOT NULL DEFAULT 0,
      invitations INTEGER NOT NULL DEFAULT 0
    );
    CREATE TABLE IF NOT EXISTS max_wishes_2027_draws (
      user_id BIGINT REFERENCES max_wishes_2027(user_id),
      token TEXT NOT NULL,
      round_no INTEGER NOT NULL,
      card INTEGER NOT NULL CHECK (card BETWEEN 1 AND 35),
      opened_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      PRIMARY KEY (user_id, token),
      UNIQUE (user_id, round_no, card)
    );
  `);

  await pool.query(`
    ALTER TABLE max_wishes_2027 ADD COLUMN IF NOT EXISTS cycle_cards INTEGER[];
    ALTER TABLE max_wishes_2027_draws ADD COLUMN IF NOT EXISTS level TEXT;
    ALTER TABLE max_wishes_2027_draws ADD COLUMN IF NOT EXISTS prize_id BIGINT;
    CREATE UNIQUE INDEX IF NOT EXISTS max_wishes_one_per_level
      ON max_wishes_2027_draws(user_id, level) WHERE prize_id IS NOT NULL;
  `);

  // Новогодние предсказания (общие с Telegram-ботом — одна БД, один пул призов)
  await pool.query(`
    CREATE TABLE IF NOT EXISTS fortune_events (
      id        BIGSERIAL PRIMARY KEY,
      user_id   BIGINT NOT NULL,
      kind      TEXT NOT NULL CHECK (kind IN ('open', 'draw')),
      level     TEXT CHECK (level IN ('bronze', 'silver', 'gold')),
      text      TEXT,
      platform  TEXT NOT NULL DEFAULT 'telegram',
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
  `);
  await pool.query(`CREATE INDEX IF NOT EXISTS idx_fortune_events_user ON fortune_events(user_id);`);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS fortune_prizes (
      id          BIGSERIAL PRIMARY KEY,
      prize_type  TEXT NOT NULL CHECK (prize_type IN ('silver', 'gold')),
      code        TEXT NOT NULL,
      expires_at  DATE,
      used_by     BIGINT,
      used_at     TIMESTAMPTZ,
      created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
  `);

  await pool.query(`ALTER TABLE fortune_events ADD COLUMN IF NOT EXISTS platform TEXT DEFAULT 'telegram';`);

  // Миграция: добавляем колонки, если их нет
  await pool.query(`ALTER TABLE users ADD COLUMN IF NOT EXISTS platform TEXT DEFAULT 'telegram';`);
  await pool.query(`ALTER TABLE users ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ DEFAULT NOW();`);
  await pool.query(`ALTER TABLE users ADD COLUMN IF NOT EXISTS bonus_generations INT NOT NULL DEFAULT 0;`);
  await pool.query(`ALTER TABLE generations ADD COLUMN IF NOT EXISTS platform TEXT DEFAULT 'telegram';`);
  await pool.query(`ALTER TABLE generations ADD COLUMN IF NOT EXISTS description TEXT;`);
  await pool.query(`ALTER TABLE users ADD COLUMN IF NOT EXISTS group_expires_at TIMESTAMPTZ DEFAULT NULL;`);

  console.log('✅ База данных инициализирована');
}

/**
 * Возвращает tier пользователя с учётом истечения group-тарифа.
 * Если group_expires_at истёк — сбрасывает tier на 'free' и возвращает 'free'.
 */
export async function getUserTier(userId) {
  const { rows } = await pool.query(
    'SELECT tier, group_expires_at FROM users WHERE user_id = $1',
    [userId],
  );
  if (!rows[0]) return null;

  const { tier, group_expires_at } = rows[0];

  if (tier === 'group' && group_expires_at && new Date(group_expires_at) < new Date()) {
    await pool.query(
      `UPDATE users SET tier = 'free', group_expires_at = NULL WHERE user_id = $1`,
      [userId],
    );
    return 'free';
  }

  return tier;
}

/**
 * Устанавливает group-тариф с истечением в конце текущего месяца.
 */
export async function setGroupTier(userId, platform = 'max') {
  const now = new Date();
  const expiresAt = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1, 0, 0, 0));
  await pool.query(
    `INSERT INTO users (user_id, tier, platform, group_expires_at)
     VALUES ($1, 'group', $2, $3)
     ON CONFLICT (user_id)
     DO UPDATE SET tier = 'group', group_expires_at = $3`,
    [userId, platform, expiresAt],
  );
}

/**
 * Создаёт или обновляет tier пользователя.
 */
export async function setUserTier(userId, tier, platform = 'max') {
  await pool.query(
    `INSERT INTO users (user_id, tier, platform)
     VALUES ($1, $2, $3)
     ON CONFLICT (user_id)
     DO UPDATE SET tier = $2`,
    [userId, tier, platform],
  );
}

/**
 * Создаёт запись пользователя с tier='none', если её нет.
 */
export async function createOrUpdateUser(userId, platform = 'max') {
  await pool.query(
    `INSERT INTO users (user_id, tier, platform)
     VALUES ($1, 'none', $2)
     ON CONFLICT (user_id) DO NOTHING`,
    [userId, platform],
  );
}

/**
 * Возвращает количество генераций пользователя в текущем месяце.
 */
export async function getUsageThisMonth(userId) {
  const { rows } = await pool.query(
    `SELECT COUNT(*) AS cnt
     FROM generations
     WHERE user_id = $1
       AND DATE_TRUNC('month', created_at) = DATE_TRUNC('month', NOW())`,
    [userId],
  );
  return parseInt(rows[0]?.cnt ?? '0', 10);
}

/**
 * Записывает новую генерацию.
 */
export async function incrementUsage(userId, contentType, platform = 'max', description = null) {
  await pool.query(
    'INSERT INTO generations (user_id, content_type, platform, description) VALUES ($1, $2, $3, $4)',
    [userId, contentType, platform, description],
  );
}

/**
 * Возвращает накопленный бонус генераций пользователя.
 */
export async function getBonusGenerations(userId) {
  const { rows } = await pool.query(
    'SELECT bonus_generations FROM users WHERE user_id = $1',
    [userId],
  );
  return parseInt(rows[0]?.bonus_generations ?? '0', 10);
}

/**
 * Добавляет бонусные генерации пользователю.
 */
export async function addBonusGenerations(userId, amount) {
  await pool.query(
    `UPDATE users SET bonus_generations = bonus_generations + $2 WHERE user_id = $1`,
    [userId, amount],
  );
}

/**
 * Записывает реферала и возвращает true, если запись прошла успешно.
 * Возвращает false, если referred_id уже был реферирован.
 */
export async function recordReferral(referrerId, referredId) {
  const { rowCount } = await pool.query(
    `INSERT INTO referrals (referrer_id, referred_id)
     VALUES ($1, $2)
     ON CONFLICT (referred_id) DO NOTHING`,
    [referrerId, referredId],
  );
  return rowCount > 0;
}

/**
 * Возвращает количество приглашённых пользователей.
 */
export async function getReferralCount(userId) {
  const { rows } = await pool.query(
    'SELECT COUNT(*) AS cnt FROM referrals WHERE referrer_id = $1',
    [userId],
  );
  return parseInt(rows[0]?.cnt ?? '0', 10);
}

/**
 * Возвращает дату истечения group-тарифа или null.
 */
export async function getGroupExpiry(userId) {
  const { rows } = await pool.query(
    'SELECT group_expires_at FROM users WHERE user_id = $1',
    [userId],
  );
  return rows[0]?.group_expires_at ?? null;
}

/**
 * Возвращает все user_id пользователей MAX-бота (для рассылки).
 */
export async function getAllUserIds() {
  const { rows } = await pool.query(
    "SELECT user_id FROM users WHERE platform = 'max'",
  );
  return rows.map((r) => r.user_id);
}

/**
 * Возвращает последние генерации для администраторов (пагинация по 20).
 */
export async function getRecentGenerations(offset = 0, limit = 20) {
  const { rows } = await pool.query(
    `SELECT g.id, g.user_id, g.content_type, g.description, g.created_at,
            u.tier
     FROM generations g
     LEFT JOIN users u ON u.user_id = g.user_id
     WHERE g.platform = 'max'
     ORDER BY g.created_at DESC
     LIMIT $1 OFFSET $2`,
    [limit, offset],
  );
  return rows;
}

/**
 * Возвращает агрегированную статистику для администраторов.
 */
export async function getAdminStats() {
  const { rows: totalUsers } = await pool.query(
    "SELECT COUNT(*) AS cnt FROM users WHERE platform = 'max'",
  );

  const { rows: byTier } = await pool.query(
    `SELECT tier, COUNT(*) AS cnt
     FROM users
     WHERE platform = 'max'
     GROUP BY tier
     ORDER BY tier`,
  );

  const { rows: genToday } = await pool.query(
    `SELECT COUNT(*) AS cnt
     FROM generations
     WHERE platform = 'max'
       AND created_at >= CURRENT_DATE`,
  );

  const { rows: genMonth } = await pool.query(
    `SELECT COUNT(*) AS cnt
     FROM generations
     WHERE platform = 'max'
       AND DATE_TRUNC('month', created_at) = DATE_TRUNC('month', NOW())`,
  );

  const { rows: genByType } = await pool.query(
    `SELECT content_type, COUNT(*) AS cnt
     FROM generations
     WHERE platform = 'max'
       AND DATE_TRUNC('month', created_at) = DATE_TRUNC('month', NOW())
     GROUP BY content_type
     ORDER BY cnt DESC`,
  );

  return {
    totalUsers: parseInt(totalUsers[0]?.cnt ?? '0', 10),
    byTier,
    genToday: parseInt(genToday[0]?.cnt ?? '0', 10),
    genMonth: parseInt(genMonth[0]?.cnt ?? '0', 10),
    genByType,
  };
}

// ── Новогодние предсказания (fortune) ───────────────────────────────

export async function addFortuneEvent(userId, kind, level = null, text = null, platform = 'max') {
  const { rows } = await pool.query(
    `INSERT INTO fortune_events (user_id, kind, level, text, platform)
     VALUES ($1, $2, $3, $4, $5) RETURNING id`,
    [userId, kind, level, text, platform],
  );
  return rows[0].id;
}

/**
 * Возвращает тексты уже показанных пользователю предсказаний (чтобы не повторяться).
 */
export async function getUserFortuneHistory(userId) {
  const { rows } = await pool.query(
    `SELECT text FROM fortune_events
     WHERE user_id = $1 AND kind = 'draw' AND text IS NOT NULL
     ORDER BY created_at ASC`,
    [userId],
  );
  return rows.map((r) => r.text);
}

/**
 * Атомарно резервирует свободный код за пользователем (без race condition).
 * Возвращает строку приза или null, если свободных кодов нет.
 */
export async function claimPrize(type, userId, client = pool) {
  const { rows } = await client.query(
    `UPDATE fortune_prizes
     SET used_by = $2, used_at = NOW()
     WHERE id = (
       SELECT id FROM fortune_prizes
       WHERE prize_type = $1
         AND used_by IS NULL
         AND (expires_at IS NULL OR expires_at >= CURRENT_DATE)
       ORDER BY id ASC
       LIMIT 1
       FOR UPDATE SKIP LOCKED
     )
     RETURNING *, to_char(expires_at, 'DD.MM.YYYY') AS until`,
    [type, userId],
  );
  return rows[0] || null;
}

export async function addFortunePrize(type, code, expiresAt = null) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    // Сериализуем повторные добавления кода из MAX без миграции общей таблицы.
    await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', [code]);
    const result = await client.query(
      `INSERT INTO fortune_prizes (prize_type, code, expires_at)
       SELECT $1, $2, $3 WHERE NOT EXISTS (SELECT 1 FROM fortune_prizes WHERE code=$2)`,
      [type, code, expiresAt]);
    await client.query('COMMIT');
    return result.rowCount === 1;
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

export async function listFortunePrizes() {
  const { rows } = await pool.query(
    `SELECT * FROM fortune_prizes ORDER BY prize_type, used_by NULLS FIRST, id`,
  );
  return rows;
}

// Сериализуем выбор одного пользователя, в том числе между экземплярами бота.
export async function withWishPlayer(userId, play) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query('INSERT INTO max_wishes_2027(user_id) VALUES ($1) ON CONFLICT DO NOTHING', [userId]);
    const { rows: [player] } = await client.query(
      'SELECT * FROM max_wishes_2027 WHERE user_id=$1 FOR UPDATE', [userId]);
    await play(player, {
      async lookup(token) {
        const { rows } = await client.query(
          `SELECT d.card, d.level, p.code, to_char(p.expires_at, 'DD.MM.YYYY') AS until
           FROM max_wishes_2027_draws d LEFT JOIN fortune_prizes p
             ON p.id=d.prize_id AND p.used_by=d.user_id AND p.prize_type=d.level
           WHERE d.user_id=$1 AND d.token=$2`, [userId, token]);
        return rows[0];
      },
      async record(token, card, { level, award }) {
        let prize;
        if (award && (level === 'silver' || level === 'gold')) {
          // Строка игрока уже заблокирована. Лимит действует для всех кругов.
          const prior = await client.query(
            `SELECT 1 FROM max_wishes_2027_draws
             WHERE user_id=$1 AND level=$2 AND prize_id IS NOT NULL`, [userId, level]);
          if (!prior.rowCount) prize = await claimPrize(level, userId, client);
        }
        await client.query(
          `INSERT INTO max_wishes_2027_draws(user_id,token,round_no,card,level,prize_id)
           VALUES ($1,$2,$3,$4,$5,$6)`,
          [userId, token, player.round_no, card, level, prize?.id]);
        return { card, level, code: prize?.code, until: prize?.until };
      },
    });
    await client.query(`UPDATE max_wishes_2027 SET round_no=$2, opened=$3, offer=$4,
      visits=$5, invitations=$6, cycle_cards=$7 WHERE user_id=$1`,
      [userId, player.round_no, player.opened, player.offer, player.visits, player.invitations, player.cycle_cards]);
    await client.query('COMMIT');
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

export async function recordWishClick(callbackId, action) {
  await pool.query(
    `INSERT INTO max_wishes_2027_clicks(callback_id,action) VALUES ($1,$2)
     ON CONFLICT (callback_id) DO NOTHING`, [callbackId, action]);
}

export async function getWishStats() {
  // Один снимок для всех показателей. Посетители могут заходить обоими способами.
  const { rows: [stats] } = await pool.query(`
    WITH players AS (
      SELECT user_id, invitations, visits,
        EXISTS (SELECT 1 FROM max_wishes_2027_draws d WHERE d.user_id=p.user_id) AS played
      FROM max_wishes_2027 p
    )
    SELECT * FROM (
      SELECT count(*) FILTER (WHERE played) participants,
        count(*) FILTER (WHERE visits + invitations > 0) visitors,
        count(*) FILTER (WHERE invitations > 0) invited,
        count(*) FILTER (WHERE invitations > 0 AND played) invited_players,
        coalesce(sum(invitations),0) invite_visits
      FROM players
    ) u CROSS JOIN (
      SELECT count(*) draws,
        count(*) FILTER (WHERE (opened_at AT TIME ZONE 'Europe/Moscow')::date =
          (now() AT TIME ZONE 'Europe/Moscow')::date) today,
        count(*) FILTER (WHERE level='gold') gold,
        count(*) FILTER (WHERE level='silver') silver,
        count(*) FILTER (WHERE level='bronze') bronze,
        count(*) FILTER (WHERE level IS NULL) legacy,
        count(*) FILTER (WHERE level='gold' AND prize_id IS NOT NULL) gold_won,
        count(*) FILTER (WHERE level='silver' AND prize_id IS NOT NULL) silver_won
      FROM max_wishes_2027_draws
    ) d CROSS JOIN (
      SELECT count(*) FILTER (WHERE prize_type='gold') gold_left,
        count(*) FILTER (WHERE prize_type='silver') silver_left
      FROM fortune_prizes
      WHERE used_by IS NULL AND (expires_at IS NULL OR expires_at >= CURRENT_DATE)
    ) inventory CROSS JOIN (
      SELECT coalesce(jsonb_object_agg(action,n),'{}'::jsonb) clicks,
        to_char(min(first_click) AT TIME ZONE 'Europe/Moscow','DD.MM.YYYY HH24:MI') since
      FROM (SELECT action, count(*) n, min(clicked_at) first_click
            FROM max_wishes_2027_clicks GROUP BY action) grouped
    ) activity
  `);
  return stats;
}
