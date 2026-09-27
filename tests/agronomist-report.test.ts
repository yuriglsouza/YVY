import test from 'node:test';
import assert from 'node:assert/strict';
import { reportHistory, parseReportWeather, fetchReportPrediction, fetchReportWeather, buildAgronomistPrompt, generateAgronomistReport } from '../server/agronomist-report';
import { parseReportAnalysis } from '../shared/report-analysis';
import { createReportPdf, pdfNumber } from '../client/src/lib/report-pdf';
import { sampleFarm, sampleReading, sampleHistory, sampleReport, sampleAnalysis } from './fixtures/report';
import { GoogleGenerativeAI } from '@google/generative-ai';
import { readFileSync } from 'node:fs';

test('report history excludes future, foreign and simulated records and deduplicates dates', () => {
  const rows = [...sampleHistory, { ...sampleReading, id: 100, farmId: 99 }, { ...sampleReading, id: 101, date: '2026-10-10' }, { ...sampleReading, id: 102, date: '2026-09-13', isSimulated: true }];
  const copy = JSON.stringify(rows);
  const history = reportHistory(rows, sampleReading);
  assert.equal(history.length, 12); assert.equal(history.at(-1)?.id, sampleReading.id);
  assert.equal(JSON.stringify(rows), copy);
});
test('weather retains actual zero, missing values, dates and seven days', () => {
  const result = parseReportWeather({ current: { temperature_2m: 0 }, daily: { time: Array(9).fill('2026-09-26'), precipitation_sum: [0], temperature_2m_min: [null] } });
  assert.equal(result?.days.length, 7); assert.equal(result?.currentTemp, 0);
  assert.equal(result?.days[0].rain, 0); assert.equal(result?.days[0].min, null);
  assert.equal(result?.days[1].rain, null); assert.equal(parseReportWeather({}), null);
});
test('optional weather and prediction failures degrade without fabricated values', async t => {
  const before = process.env.PYTHON_SERVICE_URL;
  process.env.PYTHON_SERVICE_URL = 'https://python.test';
  t.after(() => before === undefined ? delete process.env.PYTHON_SERVICE_URL : process.env.PYTHON_SERVICE_URL = before);
  let calls = 0;
  t.mock.method(globalThis, 'fetch', async () => { calls++; throw new Error('offline'); });
  assert.equal(await fetchReportWeather(sampleFarm), null);
  assert.equal(await fetchReportPrediction(sampleFarm, sampleReading, sampleHistory, new Date('2026-09-26')), null);
  const count = calls;
  assert.equal(await fetchReportPrediction(sampleFarm, sampleReading, sampleHistory, new Date('2026-11-01')), null);
  assert.equal(await fetchReportPrediction(sampleFarm, sampleReading, sampleHistory.slice(0, 3), new Date('2026-09-26')), null);
  assert.equal(calls, count);
});
test('prompt separates climate, LST and predictive scenario and validates structured output', async t => {
  const context = { farm: sampleFarm, reading: sampleReading, history: sampleHistory, weather: null, prediction: null, fieldVisits: '[]', generatedAt: '2026-09-26' };
  const prompt = buildAgronomistPrompt(context);
  assert.match(prompt, /NÃO produtividade/); assert.match(prompt, /NÃO clima histórico/); assert.match(prompt, /Não prescrever/);
  assert.match(prompt, /"weather":null/); assert.match(prompt, /"prediction":null/);
  assert.match(prompt, /negativas NÃO são fisicamente impossíveis/);
  assert.match(prompt, /Lacunas longas/);
  assert.match(prompt, /duas casas decimais/);
  assert.ok(parseReportAnalysis(JSON.stringify(sampleAnalysis)));
  assert.equal(parseReportAnalysis('{"summary":"incompleto"}'), null);
  const before = process.env.GEMINI_API_KEY;
  process.env.GEMINI_API_KEY = 'unit-test';
  t.after(() => before === undefined ? delete process.env.GEMINI_API_KEY : process.env.GEMINI_API_KEY = before);
  let response = sampleAnalysis as unknown;
  t.mock.method(GoogleGenerativeAI.prototype, 'getGenerativeModel', () => ({ generateContent: async () => ({ response: { text: () => JSON.stringify(response) } }) }) as any);
  const report = await generateAgronomistReport(context);
  assert.deepEqual(JSON.parse(report.formalContent), sampleAnalysis);
  response = { summary: 'Incomplete' };
  await assert.rejects(() => generateAgronomistReport(context));
});

test('PDF explains unavailable images and only recovers the exact same reading', async () => {
  const image = readFileSync(new URL('../client/public/logo.png', import.meta.url));
  const reading = { ...sampleReading, satelliteImage: 'https://earthengine.googleapis.com/expired', thermalImage: 'broken' };
  const requested: string[] = [];
  let warnings: string[] = [];
  const doc = await createReportPdf({ farm: sampleFarm, report: { ...sampleReport, readingsSnapshot: null }, reading,
    history: [{ ...reading, farmId: 999, satelliteImage: 'foreign' }, { ...reading, date: '2000-01-01', satelliteImage: 'wrong-date' }, { ...reading, satelliteImage: 'repaired' }],
    onImageWarnings: value => { warnings = value; },
  }, async url => { requested.push(url); if (url === 'broken') throw new Error('offline'); return image; });
  assert.deepEqual(requested.sort(), ['broken', 'repaired']);
  assert.equal(warnings.length, 2);
  assert.ok(warnings.some(w => w.includes('não foi possível carregar')));
  assert.match(doc.output(), /\/Subtype \/Image/);
});

test('PDF survives undecodable and legacy images without empty image pages', async () => {
  const reading = { ...sampleReading, satelliteImage: 'https://earthengine.googleapis.com/expired', thermalImage: 'invalid' };
  let warnings: string[] = [];
  let calls = 0;
  const doc = await createReportPdf({ farm: sampleFarm, report: { ...sampleReport, readingsSnapshot: null }, reading, history: [],
    onImageWarnings: value => { warnings = value; },
  }, async () => { calls++; return new Uint8Array([1, 2, 3]); });
  assert.equal(calls, 1);
  assert.equal(warnings.length, 3);
  assert.ok(warnings.some(w => w.includes('endereço temporário antigo')));
  assert.doesNotMatch(doc.output(), /\/Subtype \/Image/);
});
test('PDF supports new, legacy and long reports without mutating snapshots or requiring images', async () => {
  assert.equal(pdfNumber(0), '0,00'); assert.equal(pdfNumber(null), 'Não informado');
  const copy = JSON.stringify(sampleReport);
  const doc = await createReportPdf({ farm: sampleFarm, report: sampleReport, reading: sampleReading, history: sampleHistory }, async () => null);
  assert.ok(doc.getNumberOfPages() >= 3);
  assert.match(doc.output(), /^%PDF-/);
  assert.equal(JSON.stringify(sampleReport), copy);
  const legacy = { ...sampleReport, readingsSnapshot: null, formalContent: 'Relatório legado. '.repeat(1000) };
  const long = await createReportPdf({ farm: sampleFarm, report: legacy, reading: sampleReading, history: [] }, async () => null);
  assert.ok(long.getNumberOfPages() > doc.getNumberOfPages());
});

test('PDF retains current, previous and thermal images from the selected report', async () => {
  const reading = { ...sampleReading, satelliteImage: 'current', thermalImage: 'thermal' };
  const previous = { ...sampleReading, id: 10, date: '2026-09-01', satelliteImage: 'previous' };
  const report = { ...sampleReport, readingsSnapshot: { ...(sampleReport.readingsSnapshot as object), previousReading: previous } };
  const requested: string[] = [];
  const image = readFileSync(new URL('../client/public/logo.png', import.meta.url));
  const doc = await createReportPdf({ farm: sampleFarm, report, reading, history: sampleHistory }, async url => { requested.push(url); return image; });
  assert.deepEqual(requested, ['current', 'previous', 'thermal']);
  assert.match(doc.output(), /\/Subtype \/Image/);
});

test('PDF keeps action heading and first action on the same page', async () => {
  const analysis = { ...sampleAnalysis, climate: 'Condições meteorológicas exigem avaliação em campo. '.repeat(25),
    actions: [{ priority: 'Alta', deadline: '48 horas', action: 'Vistoriar o talhão.', reason: 'Confirmar as condições observadas. '.repeat(12), verification: 'Registrar a vistoria.' }] };
  const report = { ...sampleReport, formalContent: JSON.stringify(analysis) };
  const doc = await createReportPdf({ farm: sampleFarm, report, reading: sampleReading, history: sampleHistory }, async () => null);
  const pages = doc.internal.pages.filter(Boolean).map(page => page.join('\n'));
  const actionPage = pages.find(page => page.includes('Plano de a'));
  assert.ok(actionPage?.includes('1. ALTA'));
  assert.ok(actionPage?.includes('Registrar a vistoria.'));
});
