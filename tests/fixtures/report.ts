import type { Farm, Reading, Report } from '../../shared/schema';
import type { ReportAnalysis } from '../../shared/report-analysis';

export const sampleFarm = { id: 11, name: 'Fazenda Horizonte - Unidade de demonstração', cropType: 'Feijão', sizeHa: 23.75, latitude: -27, longitude: -53 } as Farm;
export const sampleReading = { id: 12, farmId: 11, date: '2026-09-25', ndvi: .48, ndwi: -.12, ndre: .28, rvi: .75,
  otci: 1.12, temperature: 33.4, cloudCover: .42, isSimulated: false, satelliteImage: null } as Reading;
export const sampleAnalysis: ReportAnalysis = {
  summary: 'Priorizar a verificação da disponibilidade de água no campo. A leitura de 25/09 registra NDVI de 0,48 e NDWI de -0,12, sinais que justificam inspeção, mas não comprovam déficit hídrico. A previsão de dias quentes aumenta a importância de conferir a umidade do solo antes de definir qualquer intervenção.',
  diagnostic: 'O vigor observado requer acompanhamento em conjunto com o estágio da cultura. A temperatura de superfície de 33,4 °C não deve ser comparada diretamente à temperatura do ar. A cobertura de nuvens estimada em 42% no período limita a interpretação isolada dos índices ópticos; confrontar os sinais com observações de campo e radar.',
  climate: 'O cenário de demonstração indica máximas de 32 °C e chuva de 4 mm em 27/09. Esses valores são previsão, não precipitação observada na fazenda. Verificar a atualização meteorológica antes de organizar as operações de campo.',
  prediction: 'O modelo aponta NDVI de 0,51 para 26/10, com base em 12 leituras. Essa diferença não quantifica ganho de produção. O cenário não incorpora automaticamente a previsão meteorológica e ainda não possui validação externa de acurácia.',
  actions: [
    { priority: 'Alta', action: 'Verificar umidade do solo e sinais de murcha em pontos representativos.', reason: 'NDWI negativo associado a previsão de calor exige confirmação em campo.', deadline: 'Próximas 24 a 48 horas', verification: 'Registrar data, pontos inspecionados e condição da umidade; confrontar com o estágio observado.' },
    { priority: 'Média', action: 'Revisar o planejamento das operações conforme a atualização do tempo.', reason: 'A chuva prevista pode alterar as condições de acesso e execução.', deadline: 'Antes da próxima operação', verification: 'Conferir previsão local, chuva efetiva e condições do talhão.' },
    { priority: 'Rotina', action: 'Comparar a próxima leitura com a vistoria registrada.', reason: 'A evolução temporal ajuda a separar alterações persistentes de ruído óptico.', deadline: 'Na próxima leitura válida', verification: 'Verificar concordância entre vigor, água, radar e observações de campo.' },
  ],
  limitations: ['Dados fictícios utilizados exclusivamente para validar o layout; não representam uma recomendação para uma fazenda real.', 'Estágio atual, umidade medida em campo e análises de solo não foram informados.'],
};
export const sampleHistory = Array.from({ length: 12 }, (_, i) => i === 11 ? sampleReading : ({ ...sampleReading, id: i + 1, date: `2026-09-${String(i + 14).padStart(2, '0')}`, ndvi: .42 + i * .006 }));
export const sampleReport = { id: 101, farmId: 11, sourceReadingId: 12, date: new Date('2026-09-26T15:00:00Z'),
  content: sampleAnalysis.summary, formalContent: JSON.stringify(sampleAnalysis),
  readingsSnapshot: { farm: sampleFarm, currentReading: sampleReading, history: sampleHistory, generatedAt: '2026-09-26T15:00:00Z',
    climateForecast: { fetchedAt: '2026-09-26T15:00:00Z', timezone: 'America/Sao_Paulo', currentTime: '2026-09-26T12:00', currentTemp: 28,
      days: Array.from({ length: 3 }, (_, i) => ({ date: `2026-09-${i + 26}`, min: 18, max: 32, rain: i === 1 ? 4 : 0, probability: 20 + i * 15 })) },
    prediction: { date: '2026-10-26', value: .51, sampleCount: 12, basedThrough: '2026-09-25' } } } as Report;
