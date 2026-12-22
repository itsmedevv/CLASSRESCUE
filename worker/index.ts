import { parseWithRules, validateGeminiPayload } from '../src/core/parser';
import { ROOMS, TEACHERS } from '../src/core/data';
import type { ParseApiResponse } from '../src/core/types';

export interface Env {
  ASSETS: Fetcher;
  GEMINI_API_KEY?: string;
  GEMINI_MODEL?: string;
}

const SYSTEM_INSTRUCTION = [
  'You are a strict JSON parser for a college timetable disruption assistant.',
  'Extract WHO or WHAT is unavailable and from WHEN (24-hour integers between 10 and 13).',
  `Known teachers: ${TEACHERS.join(', ')}.`,
  `Known rooms: ${ROOMS.map((r) => `${r.id} (${r.type})`).join(', ')}.`,
  'Rules:',
  '- "after 11", "post 11", "from 11", "11 onwards" => fromHour: 11, toHour: 13.',
  '- If no time is mentioned (e.g. "today", "on leave", "PCs are down"), use fromHour: 10, toHour: 13.',
  '- "11-12" or "between 11 and 12" => fromHour: 11, toHour: 12.',
  '- Only return canonical names from the known lists above.',
  '- If the teacher/room is unknown, ambiguous, or unrelated to availability, set needsClarification: true and write a short polite question.',
  '- Never invent schedules, replacements, or rooms.',
].join('\n');

const RESPONSE_SCHEMA = {
  type: 'object',
  properties: {
    needsClarification: { type: 'boolean' },
    question: { type: 'string' },
    summary: { type: 'string' },
    disruptions: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          kind: { type: 'string', enum: ['teacher', 'room'] },
          target: { type: 'string' },
          fromHour: { type: 'integer' },
          toHour: { type: 'integer' },
        },
        required: ['kind', 'target', 'fromHour', 'toHour'],
      },
    },
  },
  required: ['needsClarification', 'disruptions'],
};

interface InteractionResponse {
  output_text?: string;
  steps?: Array<{
    type?: string;
    content?: Array<{ type?: string; text?: string }>;
  }>;
  outputs?: Array<{ type?: string; text?: string }>;
}

function extractTextFromInteraction(data: InteractionResponse): string | null {
  if (typeof data.output_text === 'string' && data.output_text.trim()) {
    return data.output_text;
  }
  if (Array.isArray(data.steps)) {
    for (let i = data.steps.length - 1; i >= 0; i--) {
      const step = data.steps[i];
      if (step?.type === 'model_output' && Array.isArray(step.content)) {
        const textBlock = step.content.find((c) => c?.type === 'text' && typeof c.text === 'string');
        if (textBlock?.text) return textBlock.text;
      }
    }
  }
  if (Array.isArray(data.outputs)) {
    for (let i = data.outputs.length - 1; i >= 0; i--) {
      const out = data.outputs[i];
      if (typeof out?.text === 'string' && out.text.trim()) return out.text;
    }
  }
  return null;
}

async function callGemini(text: string, apiKey: string, model: string): Promise<ParseApiResponse> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 8000);

  try {
    const res = await fetch('https://generativelanguage.googleapis.com/v1beta/interactions', {
      method: 'POST',
      headers: {
        'x-goog-api-key': apiKey,
        'Content-Type': 'application/json',
        'Api-Revision': '2026-05-20',
      },
      signal: controller.signal,
      body: JSON.stringify({
        model,
        system_instruction: SYSTEM_INSTRUCTION,
        input: text,
        response_format: {
          type: 'text',
          mime_type: 'application/json',
          schema: RESPONSE_SCHEMA,
        },
        generation_config: {
          max_output_tokens: 300,
        },
      }),
    });

    if (!res.ok) {
      throw new Error(`Gemini HTTP ${res.status}`);
    }

    const payload = (await res.json()) as InteractionResponse;
    const rawText = extractTextFromInteraction(payload);
    if (!rawText) {
      throw new Error('Gemini returned empty output');
    }

    const parsedJson: unknown = JSON.parse(rawText);
    return validateGeminiPayload(parsedJson);
  } finally {
    clearTimeout(timer);
  }
}

function jsonResponse(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
    },
  });
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);

    if (url.pathname === '/api/health') {
      return jsonResponse({
        ok: true,
        geminiConfigured: Boolean(env.GEMINI_API_KEY && env.GEMINI_API_KEY.trim().length > 0),
        model: env.GEMINI_MODEL || 'gemini-3.5-flash-lite',
      });
    }

    if (url.pathname === '/api/parse') {
      if (request.method !== 'POST') {
        return jsonResponse({ error: 'Method not allowed' }, 405);
      }

      let body: { text?: unknown };
      try {
        body = (await request.json()) as { text?: unknown };
      } catch {
        return jsonResponse(
          parseWithRules('', 'Invalid request body; fell back to rule-based parser.'),
          400,
        );
      }

      const text = typeof body.text === 'string' ? body.text.trim() : '';
      if (!text) {
        return jsonResponse(parseWithRules(''), 200);
      }
      if (text.length > 400) {
        return jsonResponse({
          status: 'question',
          source: 'rule-based',
          question: 'Please keep the disruption message short (under 400 characters).',
        } satisfies ParseApiResponse);
      }

      const apiKey = env.GEMINI_API_KEY?.trim();
      const model = env.GEMINI_MODEL?.trim() || 'gemini-3.5-flash-lite';

      if (!apiKey) {
        return jsonResponse(
          parseWithRules(text, 'GEMINI_API_KEY not configured — using rule-based parser.'),
        );
      }

      try {
        const result = await callGemini(text, apiKey, model);
        return jsonResponse(result);
      } catch {
        // Never leak API key, URLs, or upstream error details to the client or logs.
        return jsonResponse(
          parseWithRules(text, 'Gemini request failed — fell back to rule-based parser.'),
        );
      }
    }

    return env.ASSETS.fetch(request);
  },
};
