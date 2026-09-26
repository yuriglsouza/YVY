// Generates a clearly labelled fictional sample with the production PDF renderer.
import { mkdir, writeFile } from 'node:fs/promises';
import { createReportPdf } from '../client/src/lib/report-pdf';
import { sampleFarm, sampleReading, sampleHistory, sampleReport } from '../tests/fixtures/report';

const doc = await createReportPdf({ farm: sampleFarm, report: sampleReport, reading: sampleReading,
  history: sampleHistory, consultant: 'Equipe técnica - demonstração' }, async () => null);
await mkdir('output/pdf', { recursive: true });
await writeFile('output/pdf/SYAZ-demonstracao-relatorio.pdf', Buffer.from(doc.output('arraybuffer')));
console.log(`PDF de demonstração: ${doc.getNumberOfPages()} páginas`);
