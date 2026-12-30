/**
 * Reads a PDF inside the browser: its own text when it has some, character recognition
 * when it is a scan. Nothing is sent to an outside service, and the engine and its
 * language files are served by Konto itself. Loaded on demand: about 6 MB, once.
 */
import workerUrl from 'tesseract.js/dist/worker.min.js?url';
import coreUrl from 'tesseract.js-core/tesseract-core-simd-lstm.wasm.js?url';
import germanUrl from '@tesseract.js-data/deu/4.0.0_best_int/deu.traineddata.gz?url';
import frenchUrl from '@tesseract.js-data/fra/4.0.0_best_int/fra.traineddata.gz?url';
import pdfWorkerUrl from 'pdfjs-dist/legacy/build/pdf.worker.min.mjs?url';
import jpxUrl from 'pdfjs-dist/wasm/openjpeg.wasm?url';
import qcmsUrl from 'pdfjs-dist/wasm/qcms_bg.wasm?url';
import { rowsOf, type TextPiece } from './textRows';

export interface ReadPage { text: string; image: string }
export type ReadingLanguage = 'deu' | 'fra';

const MAX_BYTES = 25 * 1024 * 1024;
const MAX_PAGES = 20;
const READ_DPI = 200;
/** The hosted API refuses requests over 4.5 MB, so the pictures of all pages share this. */
const IMAGE_BUDGET = 3_600_000;
/** Below this many characters, a page is a scan with at most a stamp of text. */
const MIN_TEXT = 200;

export class ReadingError extends Error {
  constructor(readonly code: 'not_pdf' | 'too_large' | 'too_many_pages') { super(code); }
}

/** The language a page is written in, when its wording says so. */
export function languageOf(text: string): ReadingLanguage | null {
  const german = (text.match(/vorsorge|pension(?:s|ierung)|versicher|beitr[aä]ge/gi) ?? []).length;
  const french = (text.match(/retraite|carri[eè]re|trimestre|relev[eé]/gi) ?? []).length;
  return german === french ? null : german > french ? 'deu' : 'fra';
}

const absolute = (url: string) => new URL(url, window.location.href).href;

function pageImage(source: HTMLCanvasElement, width: number, quality: number): string {
  const scale = Math.min(1, width / source.width);
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(source.width * scale);
  canvas.height = Math.round(source.height * scale);
  canvas.getContext('2d')!.drawImage(source, 0, 0, canvas.width, canvas.height);
  return canvas.toDataURL('image/jpeg', quality);
}

/** The best picture that fits the page's share of the request. */
function fittedImage(source: HTMLCanvasElement, budget: number): string {
  let image = '';
  for (const [width, quality] of [[1400, 0.75], [1200, 0.6], [1000, 0.5], [800, 0.4]]) {
    image = pageImage(source, width, quality);
    if (image.length <= budget) break;
  }
  return image;
}

async function startRecogniser(language: ReadingLanguage) {
  const { createWorker } = await import('tesseract.js');
  // Fetched here first: when the library fails to load a language, it leaves its worker
  // running with no way to stop it.
  const res = await fetch(language === 'deu' ? germanUrl : frenchUrl);
  if (!res.ok) throw new Error(`Language file: ${res.status}`);
  const local = URL.createObjectURL(await res.blob());
  try {
    const recogniser = await new Promise<import('tesseract.js').Worker>((resolve, reject) => {
      createWorker(language, 1, {
        // The library appends "/deu.traineddata.gz" to langPath: after a "#", that is ignored.
        workerPath: absolute(workerUrl), corePath: absolute(coreUrl), langPath: `${local}#`, workerBlobURL: false, cacheMethod: 'none',
        // Its promise never settles on a failure: this is the only signal.
        errorHandler: (e: unknown) => reject(new Error(String(e))),
      }).then(resolve, reject);
    });
    // One block of rows, and keep the gaps: they are what sets the columns apart.
    await recogniser.setParameters({ tessedit_pageseg_mode: '6' as never, preserve_interword_spaces: '1' });
    return recogniser;
  } finally {
    URL.revokeObjectURL(local);
  }
}

/** Gives pdf.js its picture decoders. Without them a scan stored as JPEG 2000 comes out blank. */
class Decoders {
  async fetch({ filename }: { filename: string }) {
    const url = ({ 'openjpeg.wasm': jpxUrl, 'qcms_bg.wasm': qcmsUrl } as Record<string, string>)[filename];
    const res = url ? await fetch(url) : null;
    if (!res?.ok) throw new Error(`Decoder ${filename} not available`);
    return new Uint8Array(await res.arrayBuffer());
  }
}

export async function readPdf(file: File, language: ReadingLanguage, onProgress: (page: number, pages: number) => void): Promise<ReadPage[]> {
  if (file.size > MAX_BYTES) throw new ReadingError('too_large');
  const data = new Uint8Array(await file.arrayBuffer());
  if (!new TextDecoder('latin1').decode(data.subarray(0, 1024)).includes('%PDF-')) throw new ReadingError('not_pdf');

  const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
  pdfjs.GlobalWorkerOptions.workerSrc = pdfWorkerUrl;
  const pdf = await pdfjs.getDocument({ data, isEvalSupported: false, WasmFactory: Decoders }).promise.catch(() => { throw new ReadingError('not_pdf'); });
  let recogniser: import('tesseract.js').Worker | null = null;
  try {
    if (pdf.numPages > MAX_PAGES) throw new ReadingError('too_many_pages');
    const pages: ReadPage[] = [];
    for (let number = 1; number <= pdf.numPages; number++) {
      onProgress(number, pdf.numPages);
      const page = await pdf.getPage(number);
      const natural = page.getViewport({ scale: 1 });
      const viewport = page.getViewport({ scale: Math.min(READ_DPI / 72, 3000 / Math.max(natural.width, natural.height)) });
      const canvas = document.createElement('canvas');
      canvas.width = Math.round(viewport.width);
      canvas.height = Math.round(viewport.height);
      await page.render({ canvas, viewport }).promise;

      const pieces: TextPiece[] = (await page.getTextContent()).items.flatMap(item => 'str' in item
        ? [{ text: item.str, x: item.transform[4], y: item.transform[5], width: item.width }] : []);
      let text = rowsOf(pieces);
      if (text.replace(/\s/g, '').length < MIN_TEXT) {
        recogniser ??= await startRecogniser(language);
        const recognise = async () => (await recogniser!.recognize(canvas, { rotateAuto: true })).data.text;
        text = await recognise();
        // The country tab only suggests the language: start again if the first page says otherwise.
        const found = number === 1 ? languageOf(text) : null;
        if (found && found !== language) {
          await recogniser.terminate();
          recogniser = await startRecogniser(found);
          text = await recognise();
        }
      }
      pages.push({ text, image: fittedImage(canvas, IMAGE_BUDGET / pdf.numPages) });
      canvas.width = canvas.height = 0; // phones run out of canvas memory otherwise
    }
    return pages;
  } finally {
    await recogniser?.terminate();
    await pdf.destroy();
  }
}
