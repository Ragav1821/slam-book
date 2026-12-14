import { jsPDF } from 'jspdf';
import { toPng } from 'html-to-image';
import { CARD_THEMES, type NormalizedGreetingCardRecord } from '../constants/cardKeepsake';

export interface PdfExportOptions {
  pageElements: HTMLElement[];
  visitorName: string;
  backdropColor: string;
  spotifyUrl?: string;
}

export interface GeneratePdfFromRecordOptions {
  pageElements: HTMLElement[];
  backdropColor?: string;
}

export function sanitizePdfFilenameSegment(name: string): string {
  const cleaned = name
    .trim()
    .replace(/[^a-zA-Z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '');
  return cleaned || 'Friend';
}

async function waitForImagesInContainer(container: HTMLElement, timeoutMs = 4000): Promise<void> {
  const imgs = Array.from(container.querySelectorAll('img'));
  await Promise.all(
    imgs.map(
      (img) =>
        new Promise<void>((resolve) => {
          if (img.complete) {
            resolve();
            return;
          }
          const timer = window.setTimeout(() => {
            cleanup();
            resolve();
          }, timeoutMs);
          const done = () => {
            window.clearTimeout(timer);
            cleanup();
            resolve();
          };
          const cleanup = () => {
            img.removeEventListener('load', done);
            img.removeEventListener('error', done);
          };
          img.addEventListener('load', done, { once: true });
          img.addEventListener('error', done, { once: true });
        })
    )
  );
}

async function renderPageToPngDataUrl(
  pageEl: HTMLElement,
  width: number,
  height: number
): Promise<string> {
  const ignoreBrokenOrExternalOnFallback = (node: HTMLElement) => {
    if (node?.tagName === 'IFRAME') return false;
    return true;
  };

  try {
    return await toPng(pageEl, {
      width,
      height,
      pixelRatio: 2,
      cacheBust: false,
      filter: ignoreBrokenOrExternalOnFallback,
    });
  } catch {
    return await toPng(pageEl, {
      width,
      height,
      pixelRatio: 2,
      cacheBust: false,
      skipFonts: true,
      filter: (node) => {
        if (node?.tagName === 'IFRAME') return false;
        if (node instanceof HTMLImageElement && node.src.startsWith('https://')) {
          return false;
        }
        return true;
      },
    });
  }
}

export async function generateGreetingCardPDF(
  entry: NormalizedGreetingCardRecord,
  { pageElements, backdropColor }: GeneratePdfFromRecordOptions
): Promise<{ filename: string; pageCount: number }> {
  const themeMeta = CARD_THEMES.find((t) => t.id === entry.themeId) || CARD_THEMES[0];
  const resolvedBackdrop = backdropColor || themeMeta.swatchPrimary;
  const resolvedName = entry.name.trim() || 'Friend';

  return exportFourPageGreetingCardPdf({
    pageElements,
    visitorName: resolvedName,
    backdropColor: resolvedBackdrop,
    spotifyUrl: entry.spotifyTrack?.url,
  });
}

export async function exportFourPageGreetingCardPdf({
  pageElements,
  visitorName,
  backdropColor,
  spotifyUrl,
}: PdfExportOptions): Promise<{ filename: string; pageCount: number }> {
  if (!Array.isArray(pageElements) || pageElements.length !== 4) {
    throw new Error('Expected 4 greeting card pages for PDF export.');
  }

  if (typeof document !== 'undefined' && document.fonts?.ready) {
    await document.fonts.ready.catch(() => undefined);
  }

  for (const el of pageElements) {
    await waitForImagesInContainer(el);
  }

  const pdf = new jsPDF({
    orientation: 'portrait',
    unit: 'pt',
    format: 'a4',
    compress: true,
  });

  const pdfW = pdf.internal.pageSize.getWidth();
  const pdfH = pdf.internal.pageSize.getHeight();
  const margin = 26;
  const maxW = pdfW - margin * 2;
  const maxH = pdfH - margin * 2;

  for (let i = 0; i < pageElements.length; i++) {
    const el = pageElements[i];
    if (i > 0) pdf.addPage('a4', 'portrait');

    // Fill outer margin gently with dark keepsake presentation frame
    pdf.setFillColor(12, 16, 22);
    pdf.rect(0, 0, pdfW, pdfH, 'F');
    pdf.setFillColor(backdropColor);
    pdf.roundedRect(margin - 2, margin - 2, maxW + 4, maxH + 4, 8, 8, 'F');

    const elRect = el.getBoundingClientRect();
    const srcW = Math.max(Math.ceil(elRect.width), 560);
    const srcH = Math.max(Math.ceil(elRect.height), 760);
    const scale = Math.min(maxW / srcW, maxH / srcH);
    const drawW = srcW * scale;
    const drawH = srcH * scale;
    const drawX = (pdfW - drawW) / 2;
    const drawY = (pdfH - drawH) / 2;

    const pngDataUrl = await renderPageToPngDataUrl(el, srcW, srcH);
    pdf.addImage(pngDataUrl, 'PNG', drawX, drawY, drawW, drawH, undefined, 'FAST');

    // Add real clickable PDF links for any Spotify anchor boxes inside this page
    if (spotifyUrl && spotifyUrl.startsWith('https://open.spotify.com/')) {
      const linkEls = Array.from(el.querySelectorAll<HTMLElement>('[data-pdf-spotify-link]'));
      for (const linkEl of linkEls) {
        const r = linkEl.getBoundingClientRect();
        if (r.width > 0 && r.height > 0) {
          const lx = drawX + (r.left - elRect.left) * scale;
          const ly = drawY + (r.top - elRect.top) * scale;
          const lw = r.width * scale;
          const lh = r.height * scale;
          pdf.link(lx, ly, lw, lh, { url: spotifyUrl });
        }
      }
    }
  }

  const filename = `SlamBook_GreetingCard_${sanitizePdfFilenameSegment(visitorName)}.pdf`;
  pdf.save(filename);
  return { filename, pageCount: 4 };
}
