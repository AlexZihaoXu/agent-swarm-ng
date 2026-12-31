/** Word and Excel files larger than this are not converted (the converter's own limit). */
export const MAX_OFFICE_BYTES = 32 * 1024 * 1024;
/** The converter gives at most 8 MiB of text; as JSON that can double. */
const MAX_ANSWER_BYTES = 17 * 1024 * 1024;
/** Longer than the converter's own waiting (25 s) and reading (20 s). */
const TIMEOUT_MS = 55_000;

export class OfficeError extends Error {}

const FORMATS = { word: 'Word document', excel: 'Excel workbook' } as const;
const DAMAGED = 'This file is damaged or incomplete, so it cannot be read. Ask for it to be sent again.';
/** Why a file cannot be read, for the agent to pass on. Only these reasons of the converter are believed. */
const REASONS: Record<string, string> = {
  password: 'This file is protected with a password, so it cannot be read. Ask for a copy without one.',
  damaged: DAMAGED,
  large:
    'This file is too large to read here, or grows too large when unpacked. Ask for a smaller part of it, or copy_file it to an assigned computer.',
  slow: 'This file took too long to read. Ask for a smaller part of it, or copy_file it to an assigned computer.',
  old: 'This file is in an older or binary Office format (.doc, .xls, .ppt, .xlsb), which cannot be read here. Ask for it saved as .docx, .xlsx or PDF, or copy_file it to an assigned computer.',
  busy: 'Other Word and Excel files are being read right now. Try again in a moment.',
};
const UNAVAILABLE =
  'Word and Excel files cannot be opened right now: the service that reads them is not available. Say so, and try again later, copy_file it to an assigned computer, or ask for a PDF or the text itself.';

/** Zip (.docx, .xlsx and many others) or the container of older and password-protected Office files. */
export const maybeOffice = (head: Uint8Array) =>
  ['504b0304', 'd0cf11e0'].includes(Buffer.from(head.subarray(0, 4)).toString('hex'));

type OfficeText = { format: (typeof FORMATS)[keyof typeof FORMATS]; text: string };
/** The last text, for the next page of the same file: a large one takes seconds to convert. */
let last: { hash: string; office: OfficeText; forget: ReturnType<typeof setTimeout> } | undefined;
const KEEP_MS = 5 * 60_000;

/**
 * A stored Word or Excel file as text (`hash` names its content), or null when it is neither. Check access before.
 */
export async function officeText(hash: string, load: () => Promise<Uint8Array>, signal?: AbortSignal) {
  if (last?.hash === hash) return last.office;
  const office = await convert(await load(), signal);
  if (office) {
    clearTimeout(last?.forget);
    last = { hash, office, forget: setTimeout(() => (last = undefined), KEEP_MS).unref() };
  }
  return office;
}

/**
 * Asks the office converter: a closed container of its own, because these files can be hostile
 * (docs/agent-files.md#word-and-excel-files). Its answer is untrusted too.
 */
async function convert(bytes: Uint8Array, signal?: AbortSignal): Promise<OfficeText | null> {
  const url = process.env.OFFICE_CONVERTER_URL;
  let answer: unknown;
  try {
    if (!url) throw new Error('not configured');
    const timeout = AbortSignal.timeout(TIMEOUT_MS);
    const response = await fetch(url, {
      method: 'POST',
      body: bytes as Uint8Array<ArrayBuffer>,
      redirect: 'error',
      signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
    });
    const chunks: Uint8Array[] = [];
    let size = 0;
    for await (const chunk of response.body as unknown as AsyncIterable<Uint8Array>) {
      size += chunk.byteLength;
      if (size > MAX_ANSWER_BYTES) throw new Error('answer too long');
      chunks.push(chunk);
    }
    if (!response.ok) throw new Error(`status ${response.status}`);
    answer = JSON.parse(Buffer.concat(chunks).toString('utf8'));
  } catch {
    signal?.throwIfAborted();
    throw new OfficeError(UNAVAILABLE);
  }
  const { kind, text, error } = (answer ?? {}) as Record<string, unknown>;
  if (error === 'kind') return null;
  if (typeof error === 'string' && Object.hasOwn(REASONS, error)) throw new OfficeError(REASONS[error]);
  if ((kind !== 'word' && kind !== 'excel') || (text !== undefined && typeof text !== 'string'))
    throw new OfficeError(UNAVAILABLE);
  return { format: FORMATS[kind], text: text ?? '' };
}
