import { api } from '@/utils/apiClient';
import { todayKey } from '@/utils/date';
import { downloadFile, type DownloadResult } from '@/utils/download';
import { syncNow } from '@/utils/sync';

interface CreatedVisitReport {
  id: string;
  periodEnd: string;
}

export async function downloadVisitFhir(): Promise<DownloadResult> {
  await syncNow();
  const report = await api.post<CreatedVisitReport>('/api/visit-reports', {});
  const bundle = await api.getText(`/api/visit-reports/${report.id}/fhir`);
  return downloadFile({
    name: `MS-Companion-visit-summary-${report.periodEnd}.fhir.json`,
    mimeType: 'application/json',
    content: bundle,
    encoding: 'utf8',
  });
}

export async function downloadMyData(): Promise<DownloadResult> {
  await syncNow();
  const json = await api.getText('/api/patient/me/export');
  return downloadFile({
    name: `ms-companion-data-${todayKey()}.json`,
    mimeType: 'application/json',
    content: json,
    encoding: 'utf8',
  });
}
