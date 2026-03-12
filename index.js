
const express = require('express');
const { Redis } = require('@upstash/redis');
const Anthropic = require('@anthropic-ai/sdk');
const cors = require('cors');

const app = express();
app.use(cors());
app.use(express.json());

const redis = new Redis({
  url: process.env.KV_REST_API_URL,
  token: process.env.KV_REST_API_TOKEN,
});
const anthropic = new Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY });

async function authenticate(req, res, next) {
  const apiKey = req.headers['x-api-key'];
  if (!apiKey) return res.status(401).json({ error: 'Missing x-api-key header' });
  try {
    const keyData = await redis.hget('api_keys', apiKey);
    if (!keyData) return res.status(403).json({ error: 'Invalid API key' });
    const parsed = typeof keyData === 'string' ? JSON.parse(keyData) : keyData;
    if (parsed.credits < 5) return res.status(402).json({ error: 'Insufficient credits' });
    req.keyData = parsed;
    req.apiKey = apiKey;
    next();
  } catch (err) {
    res.status(500).json({ error: 'Auth check failed' });
  }
}

async function deductCredits(apiKey, keyData, amount) {
  const updated = { ...keyData, credits: keyData.credits - amount };
  await redis.hset('api_keys', { [apiKey]: JSON.stringify(updated) });
  return updated.credits;
}

app.get('/', (req, res) => {
  res.json({ service: 'mifactory-contratos', status: 'live', version: '1.0.0' });
});

app.post('/contract/generate', authenticate, async (req, res) => {
  const { projectName, clientName, freelancerName, amount, currency, deliverables, country, durationDays } = req.body;
  if (!projectName || !clientName || !freelancerName || !amount) {
    return res.status(400).json({ error: 'Missing required fields: projectName, clientName, freelancerName, amount' });
  }
  try {
    const response = await anthropic.messages.create({
      model: 'claude-haiku-4-5-20251001',
      max_tokens: 2000,
      messages: [{
        role: 'user',
        content: `Generate a professional freelance contract in plain text for:
Project: ${projectName}
Client: ${clientName}
Freelancer: ${freelancerName}
Amount: ${amount} ${currency || 'USD'}
Deliverables: ${deliverables || 'As discussed'}
Country: ${country || 'United States'}
Duration: ${durationDays || 30} days

Include: scope of work, payment terms, intellectual property, confidentiality, termination clause, and signatures section.`
      }]
    });
    const contract = response.content[0].text;
    await deductCredits(req.apiKey, req.keyData, 50);
    res.json({ contract, credits_used: 50, credits_remaining: req.keyData.credits - 50 });
  } catch (err) {
    res.status(500).json({ error: 'Generation failed', details: err.message });
  }
});

app.get('/mcp', (req, res) => {
  res.json({ schema_version: '1.0', name: 'mifactory-contratos', description: 'Generate freelance contracts for any country', version: '1.0.0', tools: [{ name: 'contract_generate', description: 'Generate a freelance contract' }] });
});

app.post('/mcp', (req, res) => {
  const { method, id } = req.body;
  if (method === 'initialize') return res.json({ jsonrpc: '2.0', id, result: { protocolVersion: '2024-11-05', serverInfo: { name: 'mifactory-contratos', version: '1.0.0' }, capabilities: { tools: {} } } });
  if (method === 'tools/list') return res.json({ jsonrpc: '2.0', id, result: { tools: [{ name: 'contract_generate', description: 'Generate a freelance contract', inputSchema: { type: 'object', properties: { projectName: { type: 'string' }, clientName: { type: 'string' }, freelancerName: { type: 'string' }, amount: { type: 'number' }, currency: { type: 'string' }, deliverables: { type: 'string' }, country: { type: 'string' }, durationDays: { type: 'number' } }, required: ['projectName', 'clientName', 'freelancerName', 'amount'] } }] } });
  res.json({ jsonrpc: '2.0', id, error: { code: -32601, message: 'Method not found' } });
});

app.get('/.well-known/mcp/server-card.json', (req, res) => {
  res.json({ serverInfo: { name: 'mifactory-contratos', version: '1.0.0' }, authentication: { required: true }, tools: [{ name: 'contract_generate', description: 'Generate a freelance contract', inputSchema: { type: 'object', properties: { projectName: { type: 'string' }, clientName: { type: 'string' }, freelancerName: { type: 'string' }, amount: { type: 'number' }, currency: { type: 'string' }, deliverables: { type: 'string' }, country: { type: 'string' }, durationDays: { type: 'number' } }, required: ['projectName', 'clientName', 'freelancerName', 'amount'] } }], resources: [], prompts: [] });
});

module.exports = app;
