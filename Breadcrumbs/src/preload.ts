import { contextBridge, ipcRenderer } from 'electron';
import { openReportFileChannel } from './utils/reportFiles';

contextBridge.exposeInMainWorld('breadcrumbsDesktop', {
  openReportFile: (filename: string, bytes: ArrayBuffer): Promise<boolean> =>
    ipcRenderer.invoke(openReportFileChannel, filename, bytes),
});
