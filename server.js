const express = require('express');
const fs = require('fs');
// API Key などの環境変数は .env.local から読み込む
require('dotenv').config({ path: '.env.local' });

const app = express();
const PORT = process.env.PORT || 8080;

app.use(express.json());
app.use(express.static('public'));

// ===== 設定 =====
// 利用するLLMプロバイダを選択します（'openai' または 'gemini'）
const PROVIDER = 'openai';

// プロバイダごとに利用するモデル
const MODELS = {
    openai: 'gpt-6-luna',        // OpenAI（デフォルト）
    gemini: 'gemini-4-hydrogen', // Google Gemini
};
const MODEL = MODELS[PROVIDER];

let promptTemplate;
let customerServicePrompts;
try {
    const promptFile = fs.readFileSync('prompt.md', 'utf8');
    promptTemplate = fs.readFileSync('quiz-prompt.md', 'utf8');
    const scenarioMarker = '<!-- CUSTOMER_SERVICE_SCENARIO_PROMPT -->';
    const replyMarker = '<!-- CUSTOMER_SERVICE_REPLY_PROMPT -->';
    const scenarioIndex = promptFile.indexOf(scenarioMarker);
    const replyIndex = promptFile.indexOf(replyMarker, scenarioIndex + scenarioMarker.length);
    if (scenarioIndex < 0 || replyIndex < 0) {
        throw new Error('Customer service prompt sections are missing from prompt.md');
    }
    customerServicePrompts = {
        scenario: promptFile.slice(scenarioIndex + scenarioMarker.length, replyIndex).trim(),
        reply: promptFile.slice(replyIndex + replyMarker.length).trim()
    };
} catch (error) {
    console.error('Error reading prompt.md:', error);
    process.exit(1);
}

const OPENAI_API_ENDPOINT = 'https://api.openai.com/v1/chat/completions';
const GEMINI_API_BASE_URL = 'https://generativelanguage.googleapis.com/v1beta/models/';

// public/ 内の .html 一覧を返す（index.html がこの一覧を使ってリンクを表示する）
app.get('/api/pages', (req, res) => {
    const files = fs.readdirSync('public')
        .filter(name => name.endsWith('.html') && name !== 'index.html');
    res.json(files);
});

// Customer service game: the OpenAI key stays on the server and is never sent to the browser.
app.get('/api/customer-service/status', (req, res) => {
    res.json({ ready: Boolean(process.env.OPENAI_API_KEY) });
});

app.post('/api/customer-service', async (req, res) => {
    const { messages, promptType } = req.body || {};
    const prompt = customerServicePrompts?.[promptType];
    const validMessages = Array.isArray(messages)
        && messages.length > 0
        && messages.length <= 20
        && Boolean(prompt)
        && messages.every(message =>
            message
            && ['system', 'user', 'assistant'].includes(message.role)
            && typeof message.content === 'string'
            && message.content.length <= 12000
        );

    if (!validMessages) {
        return res.status(400).json({ error: { message: '会話データの形式が正しくありません。' } });
    }
    if (!process.env.OPENAI_API_KEY) {
        return res.status(503).json({ error: { message: 'サーバーにOpenAI APIキーが設定されていません。' } });
    }

    try {
        const response = await fetch(OPENAI_API_ENDPOINT, {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                'Authorization': `Bearer ${process.env.OPENAI_API_KEY}`
            },
            body: JSON.stringify({
                model: MODELS.openai,
                messages: [{ role: 'system', content: prompt }, ...messages],
                max_completion_tokens: 700,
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
        const text = Array.isArray(content)
            ? content.map(part => part.text || '').join('\n')
            : content;
        if (typeof text !== 'string') {
            return res.status(502).json({ error: { message: 'AIから予期しない形式の応答がありました。' } });
        }
        return res.json({ content: text });
    } catch (error) {
        console.error('Customer service API error:', error.message);
        return res.status(502).json({ error: { message: 'AIに接続できませんでした。時間をおいてもう一度お試しください。' } });
    }
});

// 問題数の上限（過剰なリクエストでトークンを浪費しないようにする）
const MAX_COUNT = 20;

app.post('/api/', async (req, res) => {
    try {
        // title と、変数置換に使うその他のキーを受け取る
        // （prompt.md がプロンプトを定義するので、リクエストでの上書きは許可しない）
        const { title = 'Generated Content', ...variables } = req.body;

        // count が指定されている場合は 1〜MAX_COUNT の範囲に収める
        if (variables.count !== undefined) {
            const count = Number(variables.count);
            if (!Number.isInteger(count) || count < 1 || count > MAX_COUNT) {
                return res.status(400).json({
                    error: `count must be an integer between 1 and ${MAX_COUNT}`,
                });
            }
        }

        // prompt.md のテンプレート変数 ${key} をリクエストの値で置換する
        const finalPrompt = fillTemplate(promptTemplate, variables);

        let result;
        if (PROVIDER === 'openai') {
            result = await callOpenAI(finalPrompt);
        } else if (PROVIDER === 'gemini') {
            result = await callGemini(finalPrompt);
        } else {
            return res.status(400).json({ error: 'Invalid provider configuration' });
        }

        res.json({
            title: title,
            data: result,
        });

    } catch (error) {
        // 詳細はサーバーログにのみ出力し、クライアントには汎用メッセージを返す
        console.error('API Error:', error);
        res.status(500).json({ error: 'Failed to generate content. Please try again.' });
    }
});

// prompt.md 内の ${key} を variables の値で安全に置換する
function fillTemplate(template, variables) {
    return template.replace(/\$\{(\w+)\}/g, (match, key) => {
        return Object.prototype.hasOwnProperty.call(variables, key)
            ? String(variables[key])
            : match; // 対応する値がなければそのまま残す
    });
}

async function callOpenAI(prompt) {
    const apiKey = process.env.OPENAI_API_KEY;
    if (!apiKey) {
        throw new Error('OPENAI_API_KEY environment variable is not set');
    }

    const response = await fetch(OPENAI_API_ENDPOINT, {
        method: 'POST',
        headers: {
            'Content-Type': 'application/json',
            'Authorization': `Bearer ${apiKey}`
        },
        body: JSON.stringify({
            model: MODEL,
            messages: [
                { role: 'system', content: prompt }
            ],
            max_completion_tokens: 2000,
            response_format: { type: "json_object" }
        })
    });

    if (!response.ok) {
        const error = await response.json();
        throw new Error(error.error?.message || 'OpenAI API error');
    }

    const data = await response.json();
    const responseText = data.choices[0].message.content;
    return extractArray(responseText);
}

async function callGemini(prompt) {
    const apiKey = process.env.GEMINI_API_KEY;
    if (!apiKey) {
        throw new Error('GEMINI_API_KEY environment variable is not set');
    }

    const response = await fetch(`${GEMINI_API_BASE_URL}${MODEL}:generateContent?key=${apiKey}`, {
        method: 'POST',
        headers: {
            'Content-Type': 'application/json'
        },
        body: JSON.stringify({
            contents: [{
                parts: [{ text: prompt }]
            }],
            generationConfig: {
                // 思考型モデルでは思考トークンもこの上限に含まれるため、余裕を持たせる
                maxOutputTokens: 8192,
                response_mime_type: "application/json",
                // クイズ生成に深い思考は不要。HIGH（既定）だと思考で上限に達し JSON が途中で切れることがある
                thinkingConfig: { thinkingLevel: "LOW" }
            }
        })
    });

    if (!response.ok) {
        const error = await response.json();
        throw new Error(error.error?.message || 'Gemini API error');
    }

    const data = await response.json();
    const responseText = data.candidates[0].content.parts[0].text;
    return extractArray(responseText);
}

// LLM が返した JSON 文字列をパースし、最初に見つかった配列を取り出す
function extractArray(responseText) {
    let parsedData;
    try {
        parsedData = JSON.parse(responseText);
    } catch (parseError) {
        throw new Error('Failed to parse LLM response: ' + parseError.message);
    }

    const arrayData = Object.values(parsedData).find(Array.isArray);
    if (!arrayData) {
        throw new Error('No array found in the LLM response object.');
    }
    return arrayData;
}

app.listen(PORT, () => {
    console.log(`Server running on http://localhost:${PORT}`);
    console.log(`Config: ${PROVIDER} - ${MODEL}`);
});
