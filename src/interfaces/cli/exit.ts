export function shouldFailCliRun(summary: {
  readonly totalFindings: number;
  readonly totalErrors: number;
  readonly hasReportWriteErrors: boolean;
  readonly failOnFinding: boolean;
}): boolean {
  return (
    summary.hasReportWriteErrors ||
    (summary.failOnFinding && (summary.totalFindings > 0 || summary.totalErrors > 0))
  );
}
