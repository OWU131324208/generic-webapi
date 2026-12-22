'use strict';

const express = require('express');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const dotenv = require('dotenv');

dotenv.config({
  path: process.env.APP_ENV_FILE || path.resolve(__dirname, '../.env.local')
});

const app = express();
const PORT = Number(process.env.PLUS_PORT || 8081);
const MODEL = process.env.OPENAI_MODEL || 'gpt-6-luna';
const OPENAI_API_ENDPOINT = 'https://api.openai.com/v1/chat/completions';
const PROMPT_FILE = path.join(__dirname, 'prompt.md');
const PUBLIC_DIR = path.join(__dirname, 'public');
const DATA_DIR = path.join(__dirname, 'data');
const LEADERBOARD_FILE = path.join(DATA_DIR, 'leaderboard.json');
const MARKERS = {
  scenario: ['<!-- DESK_SCENARIO -->', '<!-- DESK_REPLY -->'],
  reply: ['<!-- DESK_REPLY -->', '<!-- DESK_REVIEW -->'],
  review: ['<!-- DESK_REVIEW -->', null]
};

function readPrompts() {
  const source = fs.readFileSync(PROMPT_FILE, 'utf8');
  return Object.fromEntries(Object.entries(MARKERS).map(([type, [startMarker, endMarker]]) => {
    const start = source.indexOf(startMarker);
    const end = endMarker ? source.indexOf(endMarker, start + startMarker.length) : source.length;
    if (start < 0 || end < 0) throw new Error(`Prompt section missing: ${type}`);
    return [type, source.slice(start + startMarker.length, end).trim()];
  }));
}

let prompts;
try {
  prompts = readPrompts();
} catch (error) {
  console.error('プロンプトを読み込めませんでした:', error.message);
  process.exit(1);
}

app.use(express.json({ limit: '64kb' }));
app.use(express.static(PUBLIC_DIR));

fs.mkdirSync(DATA_DIR, { recursive: true });
let leaderboardWriteQueue = Promise.resolve();

app.get('/api/status', (_req, res) => {
  res.json({ ready: Boolean(process.env.OPENAI_API_KEY), model: MODEL });
});

app.get('/api/leaderboard', async (_req, res) => {
  try {
    const entries = await readLeaderboard();
    return res.json({ entries: entries.slice(0, 10) });
  } catch (error) {
    console.error('Leaderboard read failed:', error.message);
    return res.status(500).json({ error: { message: 'ランキングを読み込めませんでした。' } });
  }
});

app.post('/api/leaderboard', async (req, res) => {
  const nickname = typeof req.body?.nickname === 'string'
    ? req.body.nickname.replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, 18)
    : '';
  const score = Number(req.body?.score);
  const cases = Number(req.body?.cases);
  if (!nickname || !Number.isInteger(score) || score < 0 || score > 100
      || !Number.isInteger(cases) || cases < 1 || cases > 3) {
    return res.status(400).json({ error: { message: 'ニックネームとシフト成績を確認してください。' } });
  }

  const entry = { id: crypto.randomUUID(), nickname, score, cases, created_at: new Date().toISOString() };
  try {
    const save = leaderboardWriteQueue.then(async () => {
      const entries = await readLeaderboard();
      entries.push(entry);
      entries.sort((a, b) => b.score - a.score || a.created_at.localeCompare(b.created_at));
      const rank = entries.findIndex((item) => item.id === entry.id) + 1;
      const retained = entries.slice(0, 500);
      const tempFile = `${LEADERBOARD_FILE}.${entry.id}.tmp`;
      await fs.promises.writeFile(tempFile, JSON.stringify(retained, null, 2), 'utf8');
      await fs.promises.rename(tempFile, LEADERBOARD_FILE);
      return { rank, entries: retained.slice(0, 10) };
    });
    leaderboardWriteQueue = save.catch(() => {});
    const result = await save;
    return res.status(201).json({ entry, rank: result.rank, entries: result.entries });
  } catch (error) {
    console.error('Leaderboard write failed:', error.message);
    return res.status(500).json({ error: { message: 'ランキングを保存できませんでした。' } });
  }
});

async function readLeaderboard() {
  try {
    const contents = await fs.promises.readFile(LEADERBOARD_FILE, 'utf8');
    const parsed = JSON.parse(contents);
    return Array.isArray(parsed) ? parsed : [];
  } catch (error) {
    if (error.code === 'ENOENT') return [];
    throw error;
  }
}

app.post('/api/ai', async (req, res) => {
  const { promptType, messages } = req.body || {};
  const prompt = prompts[promptType];
  const validMessages = Array.isArray(messages)
    && messages.length > 0
    && messages.length <= 20
    && messages.every((message) => message
      && ['system', 'user', 'assistant'].includes(message.role)
      && typeof message.content === 'string'
      && message.content.length <= 18000);

  if (!prompt || !validMessages) {
    return res.status(400).json({ error: { message: 'リクエスト形式を確認してください。' } });
  }
  if (!process.env.OPENAI_API_KEY) {
    return res.status(503).json({ error: { message: 'APIキーがありません。generic-webapi/.env.local を確認してください。' } });
  }

  try {
    const response = await fetch(OPENAI_API_ENDPOINT, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${process.env.OPENAI_API_KEY}`
      },
      body: JSON.stringify({
        model: MODEL,
        messages: [{ role: 'system', content: prompt }, ...messages],
        max_completion_tokens: promptType === 'review' ? 900 : 650,
        response_format: { type: 'json_object' }
      })
    });
    const payload = await response.json().catch(() => null);
    if (!response.ok) {
      return res.status(response.status).json({
        error: { message: payload?.error?.message || 'AIへの接続に失敗しました。' }
      });
    }
    const content = payload?.choices?.[0]?.message?.content;
    const text = Array.isArray(content) ? content.map((part) => part.text || '').join('\n') : content;
    if (typeof text !== 'string') {
      return res.status(502).json({ error: { message: 'AIから予期しない形式の返答がありました。' } });
    }
    return res.json({ content: text });
  } catch (error) {
    console.error('AI request failed:', error.message);
    return res.status(502).json({ error: { message: 'AIに接続できませんでした。少し待ってからお試しください。' } });
  }
});

app.listen(PORT, () => {
  console.log(`理不尽客対応窓口 Plus: http://localhost:${PORT}`);
  console.log(`モデル: ${MODEL} / APIキー: ${process.env.OPENAI_API_KEY ? '設定済み' : '未設定'}`);
});
