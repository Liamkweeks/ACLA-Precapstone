export const REPORT_FILE_EXTENSIONS = ["pdf", "docx", "xlsx", "csv", "txt"];
export const REPORT_FILE_MAX_MB = 25;
export const openReportFileChannel = "report-file:open";

export function getReportFileExtension(name: string) {
  return name.slice(name.lastIndexOf(".") + 1).toLowerCase();
}
