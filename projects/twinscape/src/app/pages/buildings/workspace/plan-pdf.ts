import type { PDFDocumentProxy } from 'pdfjs-dist';
import { MAX_IMAGE_SIDE, PlanImage, toPlanImage } from './sb-plan-store';

/** Served by the host and by Twinscape alone, so the worker always comes from the page's own origin. */
const ASSETS = 'assets/twinscape/pdf/';
const THUMB_SIDE = 260;

/** An opened PDF. Its pages become plan images; the PDF itself is not kept. */
export interface PlanPdf {
  readonly name: string;
  readonly pages: number;
  image(page: number): Promise<PlanImage>;
  /** A small picture of a page, as a data URL. */
  thumbnail(page: number): Promise<string>;
  close(): Promise<void>;
}

export const isPdf = (file: File) => file.type === 'application/pdf' || /\.pdf$/i.test(file.name);

/** Thrown by `openPlanPdf` for a PDF that asks for a password. */
export class LockedPdfError extends Error {}

export async function openPlanPdf(file: File): Promise<PlanPdf> {
  // The legacy build also runs in browsers that are a few years old.
  const { GlobalWorkerOptions, getDocument } = await import('pdfjs-dist/legacy/build/pdf.mjs');
  const assets = new URL(ASSETS, document.baseURI).href;
  GlobalWorkerOptions.workerSrc = `${assets}pdf.worker.min.mjs`;
  const task = getDocument({
    data: await file.arrayBuffer(),
    cMapUrl: `${assets}cmaps/`,
    standardFontDataUrl: `${assets}standard_fonts/`,
    wasmUrl: `${assets}wasm/`,
  });
  try {
    const pdf = await task.promise;
    return {
      name: file.name,
      pages: pdf.numPages,
      image: async (page) => toPlanImage(await paintPage(pdf, page, MAX_IMAGE_SIDE), pdf.numPages > 1 ? `${file.name} · page ${page}` : file.name),
      thumbnail: async (page) => (await paintPage(pdf, page, THUMB_SIDE)).toDataURL('image/webp', 0.8),
      close: () => task.destroy(),
    };
  } catch (error) {
    await task.destroy();
    throw error instanceof Error && error.name === 'PasswordException' ? new LockedPdfError() : error;
  }
}

async function paintPage(pdf: PDFDocumentProxy, number: number, side: number): Promise<HTMLCanvasElement> {
  const page = await pdf.getPage(number);
  const { width, height } = page.getViewport({ scale: 1 });
  const viewport = page.getViewport({ scale: side / Math.max(width, height) });
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(viewport.width);
  canvas.height = Math.round(viewport.height);
  await page.render({ canvas, viewport }).promise;
  page.cleanup();
  return canvas;
}
