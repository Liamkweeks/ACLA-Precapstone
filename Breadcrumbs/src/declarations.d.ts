/// <reference types="@electron-forge/plugin-vite/forge-vite-env" />
declare module '*.css';

interface Window {
  breadcrumbsDesktop?: {
    openReportFile(filename: string, bytes: ArrayBuffer): Promise<boolean>;
  };
}
