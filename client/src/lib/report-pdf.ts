import { jsPDF } from 'jspdf';
import type { Farm, Reading, Report } from '../../../shared/schema';
import { parseReportAnalysis, type ReportWeather, type ReportPrediction } from '../../../shared/report-analysis';
import type { ReportConfig } from '../components/report-config-dialog';

export const pdfNumber = (n: unknown, digits = 2) => typeof n === 'number' && Number.isFinite(n)
  ? n.toLocaleString('pt-BR', { minimumFractionDigits: digits, maximumFractionDigits: digits }) : 'Não informado';
const dateLabel = (date: unknown) => {
  const match = String(date ?? '').match(/^(\d{4})-(\d{2})-(\d{2})/);
  return match ? `${match[3]}/${match[2]}/${match[1]}` : 'Não informada';
};
const safeText = (text: unknown) => String(text ?? '').replace(/[\u2010-\u2015]/g, '-').replace(/[^\x20-\x7e\xa0-\xff\n]/g, '');
const usable = (r: Reading | null | undefined): r is Reading => !!r && !r.isSimulated && !r.satelliteImage?.includes('images.unsplash.com');

async function loadImage(url: string): Promise<Uint8Array | null> {
  try {
    if (url.includes('earthengine.googleapis.com') || url.includes('images.unsplash.com')) return null;
    const parsed = new URL(url, window.location.origin);
    if (!['https:', 'http:'].includes(parsed.protocol)) return null;
    const src = parsed.origin === window.location.origin || parsed.hostname.endsWith('.supabase.co')
      ? parsed.href : `/api/proxy-image?url=${encodeURIComponent(parsed.href)}`;
    const response = await fetch(src, { signal: AbortSignal.timeout(10000) });
    if (!response.ok) return null;
    const bytes = new Uint8Array(await response.arrayBuffer());
    return bytes.length <= 10_000_000 ? bytes : null;
  } catch { return null; }
}

export async function createReportPdf(input: {
  farm: Farm; report: Report; reading: Reading | null; history: Reading[];
  consultant?: string; config?: ReportConfig; zones?: any[]; onImageWarnings?: (warnings: string[]) => void;
}, imageLoader = loadImage) {
  const { report, config } = input;
  const snapshot = report.readingsSnapshot as {
    farm?: Farm; history?: Reading[]; previousReading?: Reading;
    climateForecast?: ReportWeather; prediction?: ReportPrediction; generatedAt?: string;
  } | null;
  const farm = snapshot?.farm?.id === input.farm.id ? snapshot.farm : input.farm;
  const reading = usable(input.reading) && input.reading.farmId === farm.id ? input.reading : null;
  const previous = usable(snapshot?.previousReading) && snapshot.previousReading.farmId === farm.id
    && reading && snapshot.previousReading.date < reading.date ? snapshot.previousReading : null;
  const history = (snapshot?.history || input.history).filter(r => usable(r) && r.farmId === farm.id && reading && r.date <= reading.date)
    .sort((a, b) => a.date.localeCompare(b.date));
  const analysis = parseReportAnalysis(report.formalContent);
  const weather = snapshot?.climateForecast;
  const prediction = snapshot?.prediction;
  const emittedAt = snapshot?.generatedAt || (report.date ? new Date(report.date).toISOString() : null);
  const doc = new jsPDF({ unit: 'mm', format: 'a4', compress: true });
  doc.setProperties({ title: `SYAZ | ${farm.name} | Relatório agronômico`, author: 'SYAZ', subject: 'Monitoramento e apoio à decisão agronômica' });
  const navy = '#172D3C', green = '#087F68', muted = '#526572', pale = '#F0F5F4';
  let y = 0;
  function header() {
    doc.setFillColor(navy); doc.rect(0, 0, 210, 27, 'F');
    doc.setFont('helvetica', 'bold'); doc.setFontSize(19); doc.setTextColor('#FFFFFF'); doc.text('SYAZ', 17, 17);
    doc.setFontSize(8); doc.setFont('helvetica', 'normal'); doc.text('INTELIGÊNCIA AGRONÔMICA', 193, 16, { align: 'right' });
    doc.setFillColor(green); doc.rect(0, 27, 210, 1.5, 'F'); y = 40;
  }
  function newPage() { doc.addPage(); header(); }
  function space(height: number) { if (y + height > 273) newPage(); }
  function textHeight(value: unknown, size = 10, bold = false) {
    doc.setFont('helvetica', bold ? 'bold' : 'normal'); doc.setFontSize(size);
    return doc.splitTextToSize(safeText(value), 176).length * (size * .45 + .7) + 3;
  }
  function text(value: unknown, size = 10, color = navy, bold = false) {
    doc.setFont('helvetica', bold ? 'bold' : 'normal'); doc.setFontSize(size);
    const lines = doc.splitTextToSize(safeText(value), 176) as string[];
    const lineHeight = size * .45 + .7;
    // Keep ordinary paragraphs together; very long legacy text may span pages.
    const height = lines.length * lineHeight + 3;
    if (height <= 233) space(height);
    for (const line of lines) { space(lineHeight); doc.setFont('helvetica', bold ? 'bold' : 'normal'); doc.setFontSize(size); doc.setTextColor(color); doc.text(line, 17, y); y += lineHeight; }
    y += 3;
  }
  function section(title: string, followingHeight = 18) { space(textHeight(title, 13, true) + 3 + Math.min(followingHeight, 180)); y += 3; text(title, 13, green, true); }
  function note(value: string) { text(value, 9, muted); }
  header();
  text('RELATÓRIO AGRONÔMICO', 10, green, true);
  text(farm.name, 24, navy, true);
  note(`${farm.cropType || 'Cultura não informada'}  |  ${pdfNumber(farm.sizeHa)} ha  |  Fazenda #${farm.id}`);
  note(`Leitura: ${dateLabel(reading?.date)}  |  Emissão da análise: ${dateLabel(emittedAt)}  |  Relatório #${report.id}`);
  note(`Consultor informado: ${config?.consultantName || input.consultant || 'Equipe SYAZ'}`);
  section('01 / Síntese para decisão');
  text(analysis?.summary || report.content);
  if (!reading) note('Não há leitura real vinculada disponível. Dados simulados não são exibidos como evidência.');
  space(44);
  const metrics = [ ['NDVI / VIGOR', reading?.ndvi], ['NDWI / ÁGUA', reading?.ndwi], ['NDRE / RED EDGE', reading?.ndre],
    ['RVI / RADAR', reading?.rvi], ['OTCI / PIGMENTAÇÃO', reading?.otci], ['SUPERFÍCIE / °C', reading?.temperature] ];
  metrics.forEach(([label, value], i) => {
    const x = 17 + (i % 3) * 60, top = y + Math.floor(i / 3) * 21;
    doc.setFillColor(pale); doc.roundedRect(x, top, 56, 18, 2, 2, 'F');
    doc.setTextColor(muted); doc.setFontSize(7); doc.setFont('helvetica', 'bold'); doc.text(String(label), x + 3, top + 5);
    doc.setTextColor(navy); doc.setFontSize(typeof value === 'number' ? 14 : 8); doc.text(pdfNumber(value), x + 3, top + 13);
  }); y += 46;
  note(`Nuvens estimadas no período: ${reading?.cloudCover == null ? 'não informadas' : `${pdfNumber(reading.cloudCover * 100, 0)}%`}. Temperatura de superfície não equivale à temperatura do ar.`);
  section('02 / Diagnóstico e evolução');
  if (analysis) text(analysis.diagnostic);
  else {
    let legacy = report.formalContent || '';
    try {
      const parsed = JSON.parse(legacy);
      legacy = [parsed.diagnostic, parsed.prediction, ...(Array.isArray(parsed.recommendation) ? parsed.recommendation : [parsed.recommendation])]
        .filter(v => typeof v === 'string').join('\n\n');
    } catch { /* Plain-text legacy reports remain readable. */ }
    text(legacy || 'Parecer técnico adicional não registrado.');
    note('Análise legada: clima e projeção não foram preservados separadamente na emissão.');
  }
  if (previous && reading) note(`Variação absoluta de NDVI desde ${dateLabel(previous.date)}: ${pdfNumber(reading.ndvi - previous.ndvi)}. Não representa variação percentual de produtividade.`);

  section('03 / Clima e cenário prospectivo', analysis ? textHeight(analysis.climate) : 18);
  if (analysis) text(analysis.climate);
  if (weather) {
    note(`Fonte: Open-Meteo | Consulta: ${dateLabel(weather.fetchedAt)} | Fuso: ${weather.timezone}`);
    note(`Temperatura do ar a 2 m: ${pdfNumber(weather.currentTemp, 1)} °C | Horário local: ${weather.currentTime || 'não informado'}`);
    for (const day of weather.days) text(`${dateLabel(day.date)}  |  ${pdfNumber(day.min, 1)} a ${pdfNumber(day.max, 1)} °C  |  Chuva: ${pdfNumber(day.rain, 1)} mm  |  Prob.: ${pdfNumber(day.probability, 0)}%`, 9);
  } else note('Previsão meteorológica indisponível neste relatório. Nenhum valor foi estimado para preencher essa ausência.');
  section('Projeção de vigor / NDVI');
  if (prediction) text(`Cenário para ${dateLabel(prediction.date)}: NDVI ${pdfNumber(prediction.value)}. Base: ${prediction.sampleCount} leituras até ${dateLabel(prediction.basedThrough)}.`, 11, navy, true);
  else note('Projeção indisponível: pode faltar histórico recente suficiente ou resposta do serviço preditivo.');
  if (analysis) text(analysis.prediction);
  note('Projeção exploratória, sem acurácia validada neste relatório. Não é previsão de produtividade nem incorpora automaticamente o clima futuro.');
  const actionHeight = (action: NonNullable<typeof analysis>['actions'][number], i: number) =>
    textHeight(`${i + 1}. ${action.priority.toUpperCase()} | ${action.deadline}`, 10, true)
    + textHeight(action.action, 11, true) + textHeight(`Fundamento: ${action.reason}`)
    + textHeight(`Verificação: ${action.verification}`, 9);
  section('04 / Plano de ação priorizado', analysis ? actionHeight(analysis.actions[0], 0) : 18);
  if (analysis) for (const [i, action] of Array.from(analysis.actions.entries())) {
    space(Math.min(233, actionHeight(action, i))); text(`${i + 1}. ${action.priority.toUpperCase()} | ${action.deadline}`, 10, green, true);
    text(action.action, 11, navy, true); text(`Fundamento: ${action.reason}`); note(`Verificação: ${action.verification}`);
  } else note('Consulte as recomendações do parecer legado. Ações estruturadas estarão disponíveis nas novas análises.');
  if (config?.comments?.trim()) { section('Observações do consultor'); text(config.comments); }

  section('05 / Evidências e rastreabilidade', 80);
  note('Histórico observado. Nenhuma projeção foi misturada às medições.');
  const recent = history.slice(-12);
  if (recent.length >= 2) {
    space(59); const top = y, left = 27, width = 158, height = 42;
    doc.setDrawColor('#D4DFE2'); doc.setLineWidth(.25);
    for (const value of [-1, 0, 1]) { const gy = top + (1 - value) / 2 * height; doc.line(left, gy, left + width, gy); doc.setFontSize(8); doc.setTextColor(muted); doc.text(String(value), 17, gy + 1); }
    const first = Date.parse(recent[0].date), duration = Math.max(1, Date.parse(recent[recent.length - 1].date) - first);
    const points = recent.map(r => ({ x: left + (Date.parse(r.date) - first) / duration * width, y: top + (1 - Math.max(-1, Math.min(1, r.ndvi))) / 2 * height }));
    doc.setDrawColor(green); doc.setLineWidth(.7);
    points.forEach((p, i) => { if (i) doc.line(points[i - 1].x, points[i - 1].y, p.x, p.y); });
    doc.setFontSize(8); doc.text(dateLabel(recent[0].date), left, top + 48); doc.text(dateLabel(recent[recent.length - 1].date), left + width, top + 48, { align: 'right' }); y += 57;
  }
  const tableRow = (cells: string[], heading = false) => {
    space(8);
    doc.setFillColor(heading ? navy : pale); doc.rect(17, y - 4, 176, 7.5, 'F');
    doc.setFont('helvetica', heading ? 'bold' : 'normal'); doc.setFontSize(9);
    doc.setTextColor(heading ? '#FFFFFF' : navy);
    cells.forEach((cell, i) => doc.text(safeText(cell), [20, 60, 88, 118, 158][i], y + 1));
    y += 8;
  };
  space(16);
  tableRow(['Data', 'NDVI', 'NDWI', 'LST (°C)', 'Nuvens (%)'], true);
  for (const r of [...recent].reverse()) {
    if (y + 8 > 273) { newPage(); tableRow(['Data', 'NDVI', 'NDWI', 'LST (°C)', 'Nuvens (%)'], true); }
    tableRow([dateLabel(r.date), pdfNumber(r.ndvi), pdfNumber(r.ndwi), r.temperature == null ? '-' : pdfNumber(r.temperature, 1), r.cloudCover == null ? '-' : pdfNumber(r.cloudCover * 100, 0)]);
  }
  if (!recent.length) note('Histórico real não disponível para esta exportação.');
  if (input.zones?.length) { section('Zonas da leitura selecionada'); for (const zone of input.zones) text(`${zone.name || zone.label || 'Zona'} | NDVI: ${pdfNumber(zone.ndvi_avg ?? zone.ndviAvg ?? zone.ndvi)} | Área: ${pdfNumber(zone.areaHa ?? zone.area_ha ?? zone.area)} ha`, 9); }
  section('06 / Limitações e responsabilidade técnica');
  for (const limitation of analysis?.limitations || ['Relatório legado: verifique as datas e a disponibilidade das evidências antes de decidir.']) note(`- ${limitation}`);
  note('Documento de apoio à decisão gerado com IA. Não substitui vistoria, receituário agronômico ou laudo assinado por profissional habilitado. Não certifica produtividade, carbono ou conformidade ambiental.');
  note(`Rastreabilidade: fazenda ${farm.id}, leitura ${reading?.id ?? 'indisponível'}, relatório ${report.id}.`);
  if (config?.includeFinancials && config.financials) {
    section('Cenários financeiros informados pelo usuário');
    const f = config.financials;
    note('Hipóteses manuais, não estimativas de produtividade da IA. Não incluem custos não informados.');
    for (const [label, yieldValue] of Object.entries(f.yields)) {
      const revenue = yieldValue * f.pricePerBag, margin = revenue - f.costPerHa;
      text(`${({ high: 'Alta', medium: 'Média', low: 'Baixa' } as Record<string, string>)[label]}: ${pdfNumber(yieldValue)} sc/ha | Receita R$ ${pdfNumber(revenue)}/ha | Margem R$ ${pdfNumber(margin)}/ha`, 9);
    }
    note(`Custo: R$ ${pdfNumber(f.costPerHa)}/ha | Preço: R$ ${pdfNumber(f.pricePerBag)}/saca.`);
  }

  const warnings: string[] = [];
  const images = [ { label: `RGB atual / ${dateLabel(reading?.date)}`, row: reading, field: 'satelliteImage' as const },
    { label: `RGB anterior / ${dateLabel(previous?.date)}`, row: previous, field: 'satelliteImage' as const },
    { label: `Imagem térmica / ${dateLabel(reading?.date)}`, row: reading, field: 'thermalImage' as const } ];
  const loaded = await Promise.all(images.map(async i => {
    const original = i.row?.[i.field];
    // A persisted replacement may repair a legacy URL, but must be the SAME reading.
    const repaired = input.history.find(r => usable(r) && r.farmId === farm.id && r.id === i.row?.id && r.date === i.row.date)?.[i.field];
    const candidates = Array.from(new Set([original, repaired].filter((url): url is string => !!url)));
    for (const url of candidates) {
      if (url.includes('earthengine.googleapis.com') || url.includes('images.unsplash.com')) continue;
      try {
        const data = await imageLoader(url);
        if (data) { const dimensions = doc.getImageProperties(data); return { ...i, data, dimensions, warning: null }; }
      } catch { /* A failed image must never prevent the textual report export. */ }
    }
    const reason = original?.includes('earthengine.googleapis.com')
      ? 'endereço temporário antigo; não há cópia permanente disponível'
      : candidates.length ? 'não foi possível carregar a imagem' : 'sem imagem registrada';
    return { ...i, data: null, dimensions: null, warning: `${i.label}: ${reason}.` };
  }));
  warnings.push(...loaded.flatMap(img => img.warning ? [img.warning] : []));
  input.onImageWarnings?.(warnings);
  const available = loaded.filter(img => img.data && img.dimensions);
  if (available.length) { newPage(); section('Registro visual de satélite'); }
  else section('Disponibilidade das imagens');
  function imagePanel(img: typeof loaded[number], x: number, width: number, height: number) {
    doc.setFont('helvetica', 'bold'); doc.setFontSize(9); doc.setTextColor(green); doc.text(img.label, x, y);
    doc.setFillColor(pale); doc.rect(x, y + 5, width, height, 'F');
    if (img.data && img.dimensions) {
      try {
        const dimensions = img.dimensions;
        const ratio = Math.min(width / dimensions.width, height / dimensions.height);
        const w = dimensions.width * ratio, h = dimensions.height * ratio;
        doc.addImage(img.data, x + (width - w) / 2, y + 5 + (height - h) / 2, w, h);
        return;
      } catch { /* Preserve the report even if an old image cannot be decoded. */ }
    }
    doc.setFont('helvetica', 'normal'); doc.setTextColor(muted); doc.setFontSize(9);
    doc.text('Imagem indisponível', x + width / 2, y + 5 + height / 2, { align: 'center' });
  }
  if (available.length) {
    const rgb = available.filter(img => img.field === 'satelliteImage');
    if (rgb.length) {
      space(90); rgb.forEach((img, i) => imagePanel(img, i === 0 ? 17 : 108, rgb.length === 1 ? 176 : 85, 72)); y += 87;
    }
    const thermal = available.find(img => img.field === 'thermalImage');
    if (thermal) { space(106); imagePanel(thermal, 17, 176, 90); y += 104; }
    note('Imagens vinculadas às leituras indicadas. Enquadramentos RGB e térmico podem diferir. Nuvens e resolução limitam a interpretação visual.');
  }
  for (const warning of warnings) note(warning);
  for (let i = 1; i <= doc.getNumberOfPages(); i++) {
    doc.setPage(i); doc.setDrawColor('#D4DFE2'); doc.setLineWidth(.3); doc.line(17, 280, 193, 280);
    doc.setTextColor(muted); doc.setFont('helvetica', 'normal'); doc.setFontSize(8);
    doc.textWithLink(`SYAZ | Relatório #${report.id} | Abrir fazenda (requer login)`, 17, 286, {
      url: `${typeof window === 'undefined' ? 'https://yvy-g8z9.vercel.app' : window.location.origin}/farms/${farm.id}`,
    });
    doc.text(`${i} / ${doc.getNumberOfPages()}`, 193, 286, { align: 'right' });
  }
  return doc;
}
