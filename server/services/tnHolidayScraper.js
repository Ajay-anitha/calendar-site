import crypto from 'node:crypto';
import * as cheerio from 'cheerio';
import * as mupdf from 'mupdf';
import pdfParse from 'pdf-parse';
import { createWorker } from 'tesseract.js';
import {
  addManualReviewAlert,
  addPendingHolidays,
  getPublicApprovedHolidays,
  hasProcessedNotification,
  recordProcessedNotification,
  updateCheckHistory,
} from '../db/holidayStore.js';

export const GAZETTE_HOME_URL = 'https://stationeryprinting.tn.gov.in/gazette.php';

export const DEFAULT_TN_SOURCES = [
  {
    name: 'Tamil Nadu Government Gazette',
    url: GAZETTE_HOME_URL,
  },
];

const MONTH_LOOKUP = {
  january: 1,
  jan: 1,
  february: 2,
  feb: 2,
  march: 3,
  mar: 3,
  april: 4,
  apr: 4,
  may: 5,
  june: 6,
  jun: 6,
  july: 7,
  jul: 7,
  august: 8,
  aug: 8,
  september: 9,
  sep: 9,
  sept: 9,
  october: 10,
  oct: 10,
  november: 11,
  nov: 11,
  december: 12,
  dec: 12,
};

const WEEKDAY_REGEX = /^(?:Sunday|Monday|Tuesday|Wednesday|Thursday|Friday|Saturday)$/i;

function pad2(num) {
  return String(num).padStart(2, '0');
}

function isBankOnlyHoliday(name) {
  return /annual closing of (?:bank )?accounts|commercial\s*(?:&|and)\s*co-?operative banks|banks only/i.test(
    name
  );
}

function isNonEnglishText(text) {
  // Detects Tamil/non-ASCII script lines (keeps standard ASCII + smart quotes/dashes)
  return /[\u0B80-\u0BFF]/.test(text);
}

function isValidCalendarDate(year, month, day) {
  if (year < 2026 || year > 2050 || month < 1 || month > 12 || day < 1 || day > 31) {
    return false;
  }
  const d = new Date(year, month - 1, day);
  return d.getFullYear() === year && d.getMonth() === month - 1 && d.getDate() === day;
}

/**
 * Determines which target holiday years (2026–2050) currently need official notifications
 * without requiring Admin to change the year manually.
 * For example, during 2026 it checks for 2026 and 2027; during 2027 it checks for 2027 and 2028.
 */
export function getTargetHolidayYears(referenceDate = new Date()) {
  const currentYear = Math.min(2050, Math.max(2026, referenceDate.getFullYear()));
  const { availableYears } = getPublicApprovedHolidays();
  const approvedSet = new Set(availableYears);

  const candidates = [currentYear];
  if (currentYear + 1 <= 2050) {
    candidates.push(currentYear + 1);
  }

  const missing = candidates.filter((y) => !approvedSet.has(y));
  return missing.length > 0 ? missing : candidates;
}

/**
 * Extracts and validates holiday rows from text (PDF text or OCR).
 * Supports both:
 * 1. Official TN Gazette multi-line table format:
 *    Sl.No. -> Holiday Name (1+ lines) -> DD.MM.YYYY -> Weekday
 * 2. Single-line format:
 *    DD.MM.YYYY [Weekday] Holiday Name
 */
export function parseHolidaysFromText(text, fallbackYear = null) {
  const results = [];
  const byDate = new Map();
  const lines = text
    .split(/\r?\n/)
    .map((line) => line.replace(/\s+/g, ' ').trim())
    .filter(Boolean);

  const upsertHoliday = (dateStr, year, rawName) => {
    const cleanName = rawName
      .replace(/^\*/, '')
      .replace(/^(?:Sunday|Monday|Tuesday|Wednesday|Thursday|Friday|Saturday)\b[\s:–-]*/i, '')
      .replace(/[\s–-]+(?:Sunday|Monday|Tuesday|Wednesday|Thursday|Friday|Saturday)\s*$/i, '')
      .replace(/^[\s:–-]+/, '')
      .trim();

    if (!cleanName || cleanName.length < 3) return;
    if (isNonEnglishText(cleanName)) return;
    if (isBankOnlyHoliday(cleanName)) return;

    if (byDate.has(dateStr)) {
      const existing = byDate.get(dateStr);
      if (!existing.name.toLowerCase().includes(cleanName.toLowerCase())) {
        existing.name = `${existing.name} / ${cleanName}`;
      }
      return;
    }

    const entry = { date: dateStr, year, name: cleanName };
    byDate.set(dateStr, entry);
    results.push(entry);
  };

  // Pass 1: Official TN Gazette multi-line table (Sl.No. -> Name lines -> DD.MM.YYYY)
  for (let i = 0; i < lines.length; i += 1) {
    const dateOnlyMatch = lines[i].match(/^(\d{1,2})[./-](\d{1,2})[./-](20\d{2})$/);
    if (!dateOnlyMatch) continue;

    const day = Number(dateOnlyMatch[1]);
    const month = Number(dateOnlyMatch[2]);
    const year = Number(dateOnlyMatch[3]);
    if (!isValidCalendarDate(year, month, day)) continue;

    const dateStr = `${year}-${pad2(month)}-${pad2(day)}`;
    const nameParts = [];

    // Look backwards up to 5 lines until we hit a serial number (e.g., "1.", "24.") or weekday/header
    for (let j = i - 1; j >= Math.max(0, i - 5); j -= 1) {
      const prev = lines[j];
      if (/^\d{1,2}\.?$/.test(prev)) break;
      if (WEEKDAY_REGEX.test(prev)) break;
      if (/^(?:Sl\.?\s*No\.?|Public Holidays|Date|Day|\(\d\)|Annexure)$/i.test(prev)) break;
      if (/^(\d{1,2})[./-](\d{1,2})[./-](20\d{2})$/.test(prev)) break;
      nameParts.unshift(prev);
    }

    if (nameParts.length > 0) {
      upsertHoliday(dateStr, year, nameParts.join(' '));
    }
  }

  // Pass 2: Single-line fallback (DD.MM.YYYY [Weekday] Name or Month DD, YYYY Name)
  for (const line of lines) {
    let dateStr = null;
    let year = null;
    let remainder = '';

    const dmyMatch = line.match(/\b(\d{1,2})[./-](\d{1,2})[./-](20\d{2})\b/);
    if (dmyMatch && line.length > dmyMatch[0].length + 3) {
      const day = Number(dmyMatch[1]);
      const month = Number(dmyMatch[2]);
      year = Number(dmyMatch[3]);
      if (isValidCalendarDate(year, month, day)) {
        dateStr = `${year}-${pad2(month)}-${pad2(day)}`;
        remainder = line.slice(dmyMatch.index + dmyMatch[0].length).trim();
      }
    }

    if (!dateStr) {
      const mdyMatch = line.match(
        /\b([A-Za-z]+)\s+(\d{1,2})(?:st|nd|rd|th)?(?:,)?\s+(20\d{2})\b/i
      );
      if (mdyMatch && MONTH_LOOKUP[mdyMatch[1].toLowerCase()]) {
        const month = MONTH_LOOKUP[mdyMatch[1].toLowerCase()];
        const day = Number(mdyMatch[2]);
        year = Number(mdyMatch[3]);
        if (isValidCalendarDate(year, month, day)) {
          dateStr = `${year}-${pad2(month)}-${pad2(day)}`;
          remainder = line.slice(mdyMatch.index + mdyMatch[0].length).trim();
        }
      }
    }

    if (!dateStr) {
      const dMonthYMatch = line.match(
        /\b(\d{1,2})(?:st|nd|rd|th)?\s+([A-Za-z]+)(?:,)?\s+(20\d{2})\b/i
      );
      if (dMonthYMatch && MONTH_LOOKUP[dMonthYMatch[2].toLowerCase()]) {
        const day = Number(dMonthYMatch[1]);
        const month = MONTH_LOOKUP[dMonthYMatch[2].toLowerCase()];
        year = Number(dMonthYMatch[3]);
        if (isValidCalendarDate(year, month, day)) {
          dateStr = `${year}-${pad2(month)}-${pad2(day)}`;
          remainder = line.slice(dMonthYMatch.index + dMonthYMatch[0].length).trim();
        }
      }
    }

    if (!dateStr && fallbackYear && fallbackYear >= 2026 && fallbackYear <= 2050) {
      const monthDayOnly = line.match(/^([A-Za-z]+)\s+(\d{1,2})\b/);
      if (monthDayOnly && MONTH_LOOKUP[monthDayOnly[1].toLowerCase()]) {
        const month = MONTH_LOOKUP[monthDayOnly[1].toLowerCase()];
        const day = Number(monthDayOnly[2]);
        if (isValidCalendarDate(fallbackYear, month, day)) {
          year = fallbackYear;
          dateStr = `${year}-${pad2(month)}-${pad2(day)}`;
          remainder = line.slice(monthDayOnly[0].length).trim();
        }
      }
    }

    if (dateStr && remainder) {
      upsertHoliday(dateStr, year, remainder);
    }
  }

  return results;
}

/**
 * Validates extracted holidays against notification metadata and expected structure.
 */
export function validateExtractedHolidays(holidays, meta = {}) {
  const valid = [];
  const seen = new Set();

  for (const h of holidays) {
    if (!h?.date || !h?.name) continue;
    const [y, m, d] = h.date.split('-').map(Number);
    if (!isValidCalendarDate(y, m, d)) continue;
    if (meta.expectedYear && y !== meta.expectedYear) continue;
    if (seen.has(h.date)) continue;
    seen.add(h.date);
    valid.push({ date: h.date, year: y, name: h.name.trim() });
  }

  if (valid.length < 5) {
    throw new Error(
      `Uncertain extraction: only ${valid.length} valid holiday(s) detected (expected an annual list).`
    );
  }

  return valid;
}

/**
 * Runs OCR on each page of a scanned PDF buffer using mupdf + tesseract.js.
 */
async function extractTextWithOcr(pdfBuffer) {
  const doc = mupdf.Document.openDocument(pdfBuffer, 'application/pdf');
  const pageCount = Math.min(doc.countPages(), 5);
  if (pageCount === 0) {
    throw new Error('PDF has 0 pages.');
  }

  let worker;
  try {
    worker = await Promise.race([
      createWorker('eng'),
      new Promise((_, reject) =>
        setTimeout(() => reject(new Error('OCR initialization timed out.')), 15000)
      ),
    ]);
    const texts = [];
    for (let i = 0; i < pageCount; i += 1) {
      const page = doc.loadPage(i);
      const pixmap = page.toPixmap(mupdf.Matrix.scale(2, 2), mupdf.ColorSpace.DeviceRGB, false, true);
      const pngBytes = pixmap.asPNG();
      const {
        data: { text },
      } = await worker.recognize(Buffer.from(pngBytes));
      if (text) texts.push(text);
    }
    return texts.join('\n');
  } finally {
    if (worker) {
      await worker.terminate().catch(() => {});
    }
  }
}

/**
 * Extracts embedded text from a PDF buffer using MuPDF, with pdf-parse fallback.
 */
function extractEmbeddedPdfText(pdfBuffer) {
  try {
    const doc = mupdf.Document.openDocument(pdfBuffer, 'application/pdf');
    const pageCount = doc.countPages();
    const parts = [];
    for (let i = 0; i < pageCount; i += 1) {
      const page = doc.loadPage(i);
      const text = page.toStructuredText('preserve-whitespace').asText();
      if (text) parts.push(text);
    }
    return parts.join('\n').trim();
  } catch {
    return '';
  }
}

/**
 * Extracts holidays from an official PDF buffer:
 * 1. Uses MuPDF (and pdf-parse fallback) for text-based PDFs.
 * 2. Falls back to mupdf + tesseract.js OCR for scanned image PDFs.
 * 3. Validates extracted dates, names, notification number, publication date, and annual count.
 */
export async function extractHolidaysFromPdfBuffer(pdfBuffer, meta = {}) {
  let rawText = extractEmbeddedPdfText(pdfBuffer);
  let extractionMethod = 'pdf-text';

  if (rawText.length < 40) {
    try {
      const parsed = await pdfParse(pdfBuffer);
      const parsedText = (parsed?.text || '').trim();
      if (parsedText.length >= 40) {
        rawText = parsedText;
      }
    } catch {
      // Ignore and fall back to OCR
    }
  }

  if (rawText.length < 40) {
    extractionMethod = 'ocr';
    rawText = await extractTextWithOcr(pdfBuffer);
  }

  if (!rawText.trim()) {
    throw new Error('PDF contains no extractable text or recognizable OCR content.');
  }

  // Prefer explicit "for the year YYYY" in notification header over publication year
  const forYearMatch = rawText.match(/for\s+the\s+year\s+(20[2-4]\d|2050)/i);
  const anyYearMatch = rawText.match(/\b(20[2-4]\d|2050)\b/);
  const detectedYear =
    meta.year ||
    (forYearMatch ? Number(forYearMatch[1]) : null) ||
    (anyYearMatch ? Number(anyYearMatch[1]) : null);

  const goMatch = rawText.match(/G\.O\.?\s*\(?Ms\.?\)?\s*No\.?\s*\d+/i);
  const notificationNumber = goMatch ? goMatch[0].replace(/\s+/g, ' ').trim() : '';
  const pubDateMatch = rawText.match(
    /(?:Dated\s*:?|Public\s*\(Miscellaneous\)\s*,)\s*(\d{1,2}[./-]\d{1,2}[./-]20\d{2}|\d{1,2}(?:st|nd|rd|th)?\s+[A-Za-z]+\s+20\d{2})/i
  );
  const publicationDate = meta.publicationDate || (pubDateMatch ? pubDateMatch[1].trim() : '');

  const parsedHolidays = parseHolidaysFromText(rawText, detectedYear);
  const validated = validateExtractedHolidays(parsedHolidays, { expectedYear: detectedYear });

  return {
    holidays: validated,
    year: detectedYear || validated[0]?.year || null,
    notificationNumber,
    publicationDate,
    sourceNotification:
      notificationNumber || meta.sourceNotification || 'Tamil Nadu Government Notification',
    extractionMethod,
  };
}

async function fetchWithTimeout(url, timeoutMs = 15000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, {
      signal: controller.signal,
      headers: {
        'User-Agent': 'Mozilla/5.0 (compatible; OfficeCalendarBot/1.0)',
        Accept: 'text/html,application/pdf,application/xhtml+xml,*/*',
      },
    });
  } finally {
    clearTimeout(timer);
  }
}

function resolveUrl(href, baseUrl) {
  try {
    return new URL(href, baseUrl).toString();
  } catch {
    return null;
  }
}

/**
 * Discovers Extraordinary Gazette year-list URLs from gazette.php and also constructs
 * publication-year list URLs for [targetYear - 1, targetYear] since publication year
 * and holiday year may differ (e.g., 2027 holidays published in 2026 Gazette list).
 */
function discoverGazetteListUrls($, baseUrl, targetYears) {
  const urls = new Set();
  const pubYears = new Set();

  for (const ty of targetYears) {
    if (ty - 1 >= 2025) pubYears.add(ty - 1);
    pubYears.add(ty);
  }

  $('a[href]').each((_, el) => {
    const href = $(el).attr('href') || '';
    const text = $(el).text().replace(/\s+/g, ' ').trim();
    if (/extra_ordinary_lists|extraordinary/i.test(`${href} ${text}`)) {
      const full = resolveUrl(href, baseUrl);
      if (full) urls.add(full);
    }
  });

  // Also check Extraordinary Gazette lists for each relevant publication year
  if (baseUrl.includes('stationeryprinting.tn.gov.in')) {
    for (const py of pubYears) {
      const encoded = Buffer.from(String(py), 'utf8').toString('base64');
      urls.add(resolveUrl(`extra_ordinary_lists.php?id=${encoded}`, baseUrl));
    }
  }

  return Array.from(urls).filter(Boolean);
}

/**
 * Searches a Gazette Extraordinary list page or notification index by content,
 * target holiday year, department, and Negotiable Instruments Act metadata—never
 * by fixed PDF filenames or issue numbers.
 */
function discoverHolidayPdfLinksFromIndex($, baseUrl, targetYears) {
  const candidates = [];
  const seenUrls = new Set();
  const targetYearSet = new Set(targetYears);

  $('tr, li').each((_, row) => {
    const rowText = $(row).text().replace(/\s+/g, ' ').trim();
    if (!rowText || rowText.length > 1200) return;

    const isAnnualPublicHoliday =
      /(?:public\s*holidays?|government\s*holidays?)/i.test(rowText) &&
      /(?:negotiable\s*instruments\s*act|erratum|corrigendum|amendment|revised)/i.test(rowText) &&
      !/bye\s*election|poll\s*for/i.test(rowText);

    if (!isAnnualPublicHoliday) return;

    const forYearMatch = rowText.match(/for\s+the\s+year\s+(20[2-4]\d|2050)/i);
    const holidayYear = forYearMatch ? Number(forYearMatch[1]) : null;
    if (holidayYear && !targetYearSet.has(holidayYear)) return;

    const issueMatch = rowText.match(/^\s*(\d{1,4})\b/);
    const gazetteIssue = issueMatch ? `Issue No. ${issueMatch[1]}` : '';
    const pubDateMatch = rowText.match(/\b(\d{2}-\d{2}-20\d{2})\b/);
    const publicationDate = pubDateMatch ? pubDateMatch[1] : '';

    $(row)
      .find('a[href]')
      .each((__, a) => {
        const href = $(a).attr('href');
        const fullUrl = resolveUrl(href, baseUrl);
        if (!fullUrl || seenUrls.has(fullUrl)) return;
        if (!fullUrl.toLowerCase().includes('.pdf')) return;
        seenUrls.add(fullUrl);

        candidates.push({
          url: fullUrl,
          title: rowText.slice(0, 180),
          year: holidayYear,
          gazetteIssue,
          publicationDate,
          sourceDocument: fullUrl.split('/').pop() || '',
        });
      });
  });

  // Fallback for generic index pages where PDF links are directly on the page
  if (candidates.length === 0) {
    $('a[href]').each((_, a) => {
      const href = $(a).attr('href') || '';
      const contextText = $(a).closest('tr, li, div, p').text().replace(/\s+/g, ' ').trim();
      const combined = `${$(a).text()} ${contextText} ${href}`;
      if (
        /(public\s*holiday|government\s*holiday|negotiable\s*instruments)/i.test(combined) &&
        !/bye\s*election|poll/i.test(combined)
      ) {
        const fullUrl = resolveUrl(href, baseUrl);
        if (!fullUrl || seenUrls.has(fullUrl) || !fullUrl.toLowerCase().includes('.pdf')) return;
        seenUrls.add(fullUrl);
        const yearMatch = combined.match(/\b(20[2-4]\d|2050)\b/);
        candidates.push({
          url: fullUrl,
          title: contextText.slice(0, 180) || 'Tamil Nadu Government Notification',
          year: yearMatch ? Number(yearMatch[1]) : null,
          publicationDate: '',
        });
      }
    });
  }

  return candidates;
}

/**
 * Checks the official Tamil Nadu Government Gazette (and any configured sources)
 * for newly published annual public holiday lists for target years (2026–2050).
 */
export async function checkOfficialTnHolidays(sources = DEFAULT_TN_SOURCES, referenceDate = new Date()) {
  const targetYears = getTargetHolidayYears(referenceDate);
  const sourcesChecked = [];
  let totalPendingAdded = 0;
  let alertCount = 0;

  for (const source of sources) {
    const sourceReport = {
      name: source.name,
      url: source.url,
      status: 'ok',
      message: '',
    };

    try {
      const response = await fetchWithTimeout(source.url);
      if (!response.ok) {
        throw new Error(`HTTP ${response.status} ${response.statusText}`.trim());
      }

      const html = await response.text();
      const $ = cheerio.load(html);

      // Collect index pages to scan: the source page itself + discovered Extraordinary Gazette year lists
      const indexUrls = [source.url, ...discoverGazetteListUrls($, source.url, targetYears)];
      const uniqueIndexUrls = Array.from(new Set(indexUrls));

      const discoveredPdfs = [];
      const seenPdfUrls = new Set();

      for (const indexUrl of uniqueIndexUrls) {
        let indexHtml = html;
        if (indexUrl !== source.url) {
          try {
            const subRes = await fetchWithTimeout(indexUrl);
            if (!subRes.ok) continue;
            indexHtml = await subRes.text();
          } catch {
            continue;
          }
        }
        const sub$ = cheerio.load(indexHtml);
        const found = discoverHolidayPdfLinksFromIndex(sub$, indexUrl, targetYears);
        for (const item of found) {
          if (!seenPdfUrls.has(item.url)) {
            seenPdfUrls.add(item.url);
            discoveredPdfs.push(item);
          }
        }
      }

      for (const pdfLink of discoveredPdfs) {
        try {
          const pdfRes = await fetchWithTimeout(pdfLink.url);
          if (!pdfRes.ok) {
            throw new Error(`HTTP ${pdfRes.status}`);
          }
          const buffer = Buffer.from(await pdfRes.arrayBuffer());
          const contentHash = crypto.createHash('sha256').update(buffer).digest('hex');

          if (hasProcessedNotification(pdfLink.url, contentHash)) {
            continue;
          }

          const extracted = await extractHolidaysFromPdfBuffer(buffer, {
            year: pdfLink.year,
            publicationDate: pdfLink.publicationDate,
            sourceNotification: pdfLink.title,
          });

          const { addedCount } = addPendingHolidays(
            extracted.holidays.map((h) => ({
              ...h,
              sourceNotification: extracted.sourceNotification,
              gazetteIssue: pdfLink.gazetteIssue || '',
              notificationNumber: extracted.notificationNumber,
              publicationDate: extracted.publicationDate,
              sourceDocument: pdfLink.sourceDocument || '',
              sourceUrl: pdfLink.url,
            }))
          );

          recordProcessedNotification({
            year: extracted.year,
            gazetteIssue: pdfLink.gazetteIssue || '',
            notificationNumber: extracted.notificationNumber,
            publicationDate: extracted.publicationDate,
            sourceDocument: pdfLink.sourceDocument || '',
            sourceNotification: extracted.sourceNotification,
            sourceUrl: pdfLink.url,
            contentHash,
            extractedCount: extracted.holidays.length,
          });
          totalPendingAdded += addedCount;
        } catch (pdfErr) {
          addManualReviewAlert({
            year: pdfLink.year,
            sourceNotification: pdfLink.title,
            sourceUrl: pdfLink.url,
            reason: `Automatic extraction uncertain or failed: ${pdfErr.message}`,
          });
          alertCount += 1;
        }
      }

      sourceReport.message =
        discoveredPdfs.length > 0
          ? `Target year(s) ${targetYears.join(', ')}: found ${discoveredPdfs.length} official holiday PDF(s), queued ${totalPendingAdded} new holiday(s) for Admin review.`
          : `Official holiday notification for ${targetYears.join(', ')} is not yet published.`;
    } catch (err) {
      sourceReport.status = 'unavailable';
      sourceReport.message = err.message;
    }

    sourcesChecked.push(sourceReport);
  }

  const allUnavailable = sourcesChecked.every((s) => s.status === 'unavailable');
  const history = updateCheckHistory({
    lastCheckedAt: new Date().toISOString(),
    nextScheduledCheckAt: new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString(),
    lastStatus: alertCount > 0 ? 'manual_review_required' : allUnavailable ? 'unavailable' : 'ok',
    lastMessage: allUnavailable
      ? 'Official Tamil Nadu Government Gazette was unavailable during this check. Will retry automatically.'
      : `Checked for ${targetYears.join(', ')}: ${totalPendingAdded} new holiday(s) queued for Admin review, ${alertCount} manual review alert(s).`,
    sourcesChecked,
  });

  return {
    targetYears,
    totalPendingAdded,
    alertCount,
    history,
  };
}
