import { Platform } from 'react-native';
import type { AuthContextValue } from '@installment/mobile-kit';
import { File, Paths } from 'expo-file-system';
import * as Print from 'expo-print';
import * as Sharing from 'expo-sharing';

/** The app's authenticated client. */
type Api = AuthContextValue['api'];

export interface DocumentRequest {
  /** The route without its extension: `/me/plans/<id>/statement`. */
  path: string;
  format: 'csv' | 'html';
  /** File name without extension, for a CSV: `ejua-plan-1F3E9A7C`. */
  filename: string;
}

/** The browser refused to open a tab for the printable page. */
export class PopupBlockedError extends Error {
  constructor() {
    super('Allow pop-ups for this site to see the page, then try again.');
    this.name = 'PopupBlockedError';
  }
}

/**
 * Gets a receipt or statement out of the app: the printable page, or a CSV.
 *
 * The routes need the shopper's bearer token, so none can be a plain link the
 * browser or the OS opens by itself; the document is fetched as text first.
 * Then it goes where each platform keeps documents:
 *
 * - **Web:** the printable page opens in a new tab, to print or save as a PDF;
 *   the CSV downloads. The tab is opened *before* the fetch, on the tap itself,
 *   and pointed at the page once it has arrived: Safari — the browser on every
 *   iPhone — blocks a tab opened after an `await`, because the tap no longer
 *   counts as what opened it.
 * - **Phone:** the printable page goes to the system print dialog, which can
 *   also save a PDF or share it; the CSV goes to the share sheet.
 *
 * The seller app's `statement-export.ts` is this one's twin; the apps do not
 * share code, by design.
 */
export async function openDocument(api: Api, req: DocumentRequest): Promise<void> {
  // Synchronously, while the tap still counts (see above).
  const tab = Platform.OS === 'web' && req.format === 'html' ? window.open('', '_blank') : null;
  if (Platform.OS === 'web' && req.format === 'html' && !tab) throw new PopupBlockedError();

  let text: string;
  try {
    ({ data: text } = await api.get<string>(`${req.path}.${req.format}`, { responseType: 'text' }));
  } catch (err) {
    tab?.close();
    throw err;
  }

  if (Platform.OS === 'web') {
    const url = URL.createObjectURL(
      new Blob([text], { type: req.format === 'csv' ? 'text/csv' : 'text/html' }),
    );
    if (tab) {
      // The page is ours, but it has no business reaching back into the app.
      tab.opener = null;
      tab.location.href = url;
    } else {
      const link = document.createElement('a');
      link.href = url;
      link.download = `${req.filename}.csv`;
      link.click();
    }
    // Long enough for the tab or the download to have read it.
    setTimeout(() => URL.revokeObjectURL(url), 60_000);
    return;
  }

  if (req.format === 'html') {
    await Print.printAsync({ html: text });
    return;
  }

  const file = new File(Paths.cache, `${req.filename}.csv`);
  file.create({ overwrite: true });
  file.write(text);
  await Sharing.shareAsync(file.uri, {
    mimeType: 'text/csv',
    UTI: 'public.comma-separated-values-text',
    dialogTitle: 'Share your statement',
  });
}
