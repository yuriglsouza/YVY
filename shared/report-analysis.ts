import { z } from 'zod';

const paragraph = z.string().trim().min(1).max(1800);
export const reportAnalysisSchema = z.object({
  summary: paragraph,
  diagnostic: paragraph,
  climate: paragraph,
  prediction: paragraph,
  actions: z.array(z.object({
    priority: z.enum(['Alta', 'Média', 'Rotina']),
    action: paragraph,
    reason: paragraph,
    deadline: z.string().min(1).max(160),
    verification: paragraph,
  })).min(1).max(5),
  limitations: z.array(paragraph).min(1).max(8),
});
export type ReportAnalysis = z.infer<typeof reportAnalysisSchema>;
export interface ReportWeather {
  fetchedAt: string;
  timezone: string;
  currentTime: string | null;
  currentTemp: number | null;
  days: { date: string; min: number | null; max: number | null; rain: number | null; probability: number | null }[];
}
export interface ReportPrediction {
  date: string;
  value: number;
  sampleCount: number;
  basedThrough: string;
}
export const REPORT_ANALYSIS_VERSION = 3;
export function parseReportAnalysis(text: string | null | undefined): ReportAnalysis | null {
  try {
    const result = reportAnalysisSchema.safeParse(JSON.parse(text || ''));
    return result.success ? result.data : null;
  } catch { return null; }
}
