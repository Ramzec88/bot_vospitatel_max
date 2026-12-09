import 'dotenv/config';

export const config = {
  botToken: process.env.MAX_BOT_TOKEN,
  openrouterApiKey: process.env.OPENROUTER_API_KEY,
  openrouterModel: process.env.OPENROUTER_MODEL || 'anthropic/claude-3.5-sonnet',
  // Базовый URL LLM-провайдера (OpenAI-совместимый API). По умолчанию — OpenRouter,
  // но можно переключить на другого провайдера (например, AITunnel) через переменную
  // окружения OPENROUTER_BASE_URL, не меняя код.
  openrouterBaseUrl: (process.env.OPENROUTER_BASE_URL || 'https://openrouter.ai/api/v1').replace(/\/+$/, ''),
  databaseUrl: process.env.DATABASE_URL,
  port: parseInt(process.env.PORT || '3000', 10),
  botUsername: process.env.BOT_USERNAME ?? '',
};

export const ADMIN_IDS = (process.env.ADMIN_IDS || '')
  .split(',')
  .map((id) => id.trim())
  .filter(Boolean);

// Лимиты генераций в месяц по тарифу
export const TIER_LIMITS = {
  admin: Infinity,
  premium: 30,
  group: 15,
  free: 5,
  none: 0,
};

// Реферальная программа
export const REFERRAL_BONUS = 5;

// Канал проекта
export const CHANNEL_URL = 'https://max.ru/channel_vospitatel_mishka_max';
export const CHANNEL_NAME = 'Воспитатель | Детский сад | Мишка Макс';

// Названия типов контента
export const CONTENT_TYPE_LABELS = {
  scenario:   '📋 Сценарий мероприятия',
  methodical: '🎵 Методический материал',
  activity:   '🎨 Занятие',
  game:       '🎮 Игра',
};
