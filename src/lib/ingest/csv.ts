import type { z } from 'zod';
import { IngestError, type QuarantinedRow, validationReason } from './validation';

type CsvRecord = { fields: string[]; lineNo: number; raw: string; reason?: string };

export function* csvRecords(content: string): Generator<CsvRecord, void> {
  let lineNo = 1;
  let recordLine = 1;
  let start = 0;
  let fields: string[] = [];
  let field = '';
  let state: 'plain' | 'quoted' | 'closed' | 'invalid' = 'plain';

  // Skip the BOM for parsing while retaining it in the original record text.
  for (let i = content.startsWith('\uFEFF') ? 1 : 0; i < content.length; i++) {
    const char = content[i]!;
    const newline = char === '\r' || char === '\n';
    const crlf = char === '\r' && content[i + 1] === '\n';
    if (state === 'quoted') {
      if (char === '"' && content[i + 1] === '"') {
        field += '"';
        i++;
      } else if (char === '"') {
        state = 'closed';
      } else if (newline) {
        field += '\n';
        if (crlf) i++;
        lineNo++;
      } else {
        field += char;
      }
    } else if (newline) {
      yield {
        fields: [...fields, field],
        lineNo: recordLine,
        raw: content.slice(start, i),
        reason: state === 'invalid' ? 'Invalid CSV quoting' : undefined,
      };
      if (crlf) i++;
      start = i + 1;
      recordLine = ++lineNo;
      fields = [];
      field = '';
      state = 'plain';
    } else if (state !== 'invalid') {
      if (char === ',') {
        fields.push(field);
        field = '';
        state = 'plain';
      } else if (char === '"' && state === 'plain' && field === '') {
        state = 'quoted';
      } else if (char === '"' || state === 'closed') {
        state = 'invalid';
      } else {
        field += char;
      }
    }
  }

  if (start < content.length) {
    yield {
      fields: [...fields, field],
      lineNo: recordLine,
      raw: content.slice(start),
      reason:
        state === 'quoted'
          ? 'Unterminated CSV quoted field'
          : state === 'invalid'
            ? 'Invalid CSV quoting'
            : undefined,
    };
  }
}

export function matchesHeader(record: CsvRecord | void, header: readonly string[]): boolean {
  return (
    !!record &&
    !record.reason &&
    record.fields.length === header.length &&
    header.every((column, index) => record.fields[index] === column)
  );
}

export function parseCsv<T extends object>(content: string, header: readonly string[], schema: z.ZodType<T>) {
  const records = csvRecords(content);
  if (!matchesHeader(records.next().value, header)) {
    throw new IngestError(`Expected CSV header ${header.join(',')}`);
  }

  const rows: (T & { lineNo: number; raw: string })[] = [];
  const quarantined: QuarantinedRow[] = [];
  for (const { fields, lineNo, raw, reason } of records) {
    if (reason || fields.length !== header.length) {
      quarantined.push({ lineNo, raw, reason: reason ?? `Expected ${header.length} CSV fields` });
      continue;
    }
    const result = schema.safeParse(
      Object.fromEntries(header.map((column, index) => [column, fields[index]])),
    );
    if (result.success) {
      rows.push({ ...result.data, lineNo, raw });
    } else {
      quarantined.push({ lineNo, raw, reason: validationReason(result.error) });
    }
  }
  return { rows, quarantined };
}
