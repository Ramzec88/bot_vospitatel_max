import axios from 'axios';
import { config, CONTENT_TYPE_LABELS } from '../config.js';

const SYSTEM_PROMPTS = {
  scenario: `Ты — опытный методист дошкольного образования.
Напиши подробный сценарий мероприятия для детского сада.
Структура: цель, оборудование, ход мероприятия (вступление, основная часть, финал).
Язык — профессиональный, доступный воспитателям. Объём — 400–600 слов.`,

  methodical: `Ты — опытный методист дошкольного образования.
Создай методический материал (конспект занятия, методические рекомендации или дидактическое пособие).
Структура: цель, задачи, материалы, описание.
Объём — 400–600 слов.`,

  activity: `Ты — опытный воспитатель детского сада.
Разработай подробный план занятия для детей.
Структура: тема, цель, задачи (обучающие, развивающие, воспитательные), оборудование, ход занятия.
Объём — 400–600 слов.`,

  game: `Ты — опытный воспитатель детского сада.
Придумай интересную игру для детей (подвижная, дидактическая или ролевая).
Структура: название, цель, оборудование, правила, ход игры, варианты усложнения.
Объём — 300–500 слов.`,
};

// Резервные модели на случай, если основная временно недоступна у провайдера
// (OpenRouter сам переключится на следующую из списка при сбое).
const FALLBACK_MODELS = [
  'anthropic/claude-3.5-sonnet',
  'openai/gpt-4o-mini',
];

/**
 * Генерирует педагогический контент через OpenRouter.
 * При временном сбое (сетевая ошибка, 404/429/5xx) делает до 2 повторных попыток.
 */
export async function generateContent({ contentType, ageGroup, groupSize, description }) {
  const systemPrompt = SYSTEM_PROMPTS[contentType] ?? SYSTEM_PROMPTS.activity;

  const userMessage = [
    `Тип контента: ${CONTENT_TYPE_LABELS[contentType] ?? contentType}`,
    `Возрастная группа: ${ageGroup}`,
    groupSize ? `Размер группы: ${groupSize}` : null,
    `Описание задачи от воспитателя: ${description}`,
  ]
    .filter(Boolean)
    .join('\n');

  const models = [config.openrouterModel, ...FALLBACK_MODELS.filter((m) => m !== config.openrouterModel)];

  const MAX_ATTEMPTS = 3;
  let lastErr;

  for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
    try {
      const response = await axios.post(
        'https://openrouter.ai/api/v1/chat/completions',
        {
          model: models[0],
          models, // OpenRouter: если model[0] недоступна, попробует следующие
          messages: [
            { role: 'system', content: systemPrompt },
            { role: 'user', content: userMessage },
          ],
          temperature: 0.7,
          max_tokens: 3000,
        },
        {
          headers: {
            Authorization: `Bearer ${config.openrouterApiKey}`,
            'Content-Type': 'application/json',
            'HTTP-Referer': 'https://github.com/pomoshnik-max',
            'X-Title': 'Pomoshnik Vospitatelya MAX',
          },
          timeout: 60_000,
        },
      );

      const choice = response.data?.choices?.[0];
      const text = choice?.message?.content;
      if (!text) throw new Error('Пустой ответ от OpenRouter');

      if (choice.finish_reason === 'length') {
        console.warn(`[openrouter] ответ обрезан по лимиту max_tokens (${text.length} символов)`);
      }

      return text.trim();
    } catch (err) {
      lastErr = err;
      console.error(`[openrouter] попытка ${attempt}/${MAX_ATTEMPTS} не удалась:`, err.message);
      if (attempt < MAX_ATTEMPTS) {
        await new Promise((r) => setTimeout(r, 1500 * attempt));
      }
    }
  }

  throw lastErr;
}
