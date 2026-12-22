export default function errorReportFilter(error: unknown): boolean {
  return (error as { data?: { code?: string } }).data?.code !== 'EXPECTED_OUTAGE'
}
