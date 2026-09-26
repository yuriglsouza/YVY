import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import { createServer } from 'node:http';
import { GoogleGenerativeAI } from '@google/generative-ai';
import { registerRoutes } from '../server/routes';
import { storage } from '../server/storage';
import { sampleAnalysis } from './fixtures/report';
import { api } from '../shared/routes';

test('report API persists full context, refreshes legacy analysis, caches identical input and never saves malformed AI', async t => {
  const key = process.env.GEMINI_API_KEY, python = process.env.PYTHON_SERVICE_URL;
  process.env.GEMINI_API_KEY = 'test'; process.env.PYTHON_SERVICE_URL = 'https://python.test';
  t.after(() => { key === undefined ? delete process.env.GEMINI_API_KEY : process.env.GEMINI_API_KEY = key;
    python === undefined ? delete process.env.PYTHON_SERVICE_URL : process.env.PYTHON_SERVICE_URL = python; });
  const owner = await storage.createUser({ email: 'report-owner@test.example', role: 'user' });
  const farm = await storage.createFarm({ userId: owner.id, name: 'Report test', cropType: 'Feijão', sizeHa: 12, latitude: -27, longitude: -53 });
  let reading: any;
  for (let i = 5; i >= 0; i--) reading = await storage.createReading({ farmId: farm.id,
    date: new Date(Date.now() - i * 86400000).toISOString().slice(0, 10), ndvi: .5, ndwi: 0, ndre: .3, rvi: .8, isSimulated: false });
  await storage.createReport({ farmId: farm.id, sourceReadingId: reading.id, content: 'Legacy', formalContent: 'Legacy' });
  let calls = 0, valid = true;
  t.mock.method(GoogleGenerativeAI.prototype, 'getGenerativeModel', () => ({ generateContent: async () => {
    calls++; return { response: { text: () => JSON.stringify(valid ? sampleAnalysis : {}) } };
  } }) as any);
  const realFetch = globalThis.fetch;
  t.mock.method(globalThis, 'fetch', async (url: any, options?: any) => {
    if (String(url).includes('api.open-meteo.com')) return Response.json({ current: { temperature_2m: 0 }, daily: { time: [reading.date], precipitation_sum: [0] } });
    if (String(url).includes('python.test')) return Response.json({ prediction: .5, forecast: [{ date: new Date(Date.now() + 28 * 86400000).toISOString().slice(0, 10), ndvi: 0 }] });
    return realFetch(url, options);
  });
  const app = express(); app.use(express.json());
  app.use((req: any, _res, next) => { req.user = owner; req.isAuthenticated = () => req.headers['x-auth'] !== 'no'; next(); });
  const server = createServer(app); await registerRoutes(server, app);
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise<void>(resolve => server.close(() => resolve())));
  const base = `http://127.0.0.1:${(server.address() as any).port}`;
  const url = base + api.reports.generate.path.replace(':id', String(farm.id));
  const post = (body = { sourceReadingId: reading.id }, auth = 'yes') => fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-auth': auth }, body: JSON.stringify(body) });
  assert.equal((await post(undefined, 'no')).status, 401);
  const generated = await post(); assert.equal(generated.status, 201);
  const report = await generated.json();
  assert.equal(report.readingsSnapshot.prediction.value, 0);
  assert.equal(report.readingsSnapshot.climateForecast.currentTemp, 0);
  assert.equal(report.readingsSnapshot.history.length, 6);
  assert.deepEqual(JSON.parse(report.formalContent), sampleAnalysis);
  const cached = await post(); assert.equal(cached.status, 200); assert.equal((await cached.json()).id, report.id); assert.equal(calls, 1);
  await storage.updateReading(reading.id, { ndvi: .6 });
  valid = false;
  assert.equal((await post()).status, 500);
  assert.equal((await storage.getReports(farm.id)).length, 2);
  assert.equal((await post({ sourceReadingId: 999999 })).status, 400);
});
