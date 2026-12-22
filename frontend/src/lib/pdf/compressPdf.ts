import { PDFDocument } from 'pdf-lib';

/**
 * Structural PDF compression.
 *
 * Exam papers are usually scanned PDFs, so the big wins (image re-encoding)
 * need an external service. What we can do safely in-process:
 * - strip identifying metadata (title/author/subject/keywords)
 * - re-save with object streams (cross-reference + object compression)
 *
 * Returns the smaller of the original and the re-saved document, so it can
 * never make a file bigger. Fails open: on any parse error the original
 * buffer is returned untouched.
 */
export async function compressPdfBuffer(buffer: Buffer): Promise<{
  buffer: Buffer;
  originalSize: number;
  compressedSize: number;
  savedBytes: number;
}> {
  const originalSize = buffer.length;

  // Guard: very large files can blow the serverless memory/time budget.
  if (originalSize > 25 * 1024 * 1024 || originalSize === 0) {
    return { buffer, originalSize, compressedSize: originalSize, savedBytes: 0 };
  }
  // Only PDFs.
  if (buffer.subarray(0, 5).toString() !== '%PDF-') {
    return { buffer, originalSize, compressedSize: originalSize, savedBytes: 0 };
  }

  try {
    const doc = await PDFDocument.load(buffer, {
      ignoreEncryption: true,
      updateMetadata: false,
    });

    // Strip identifying metadata before re-saving.
    doc.setTitle('');
    doc.setAuthor('');
    doc.setSubject('');
    doc.setKeywords([]);
    doc.setProducer('UniStudy');
    doc.setCreator('UniStudy');

    const saved = Buffer.from(
      await doc.save({ useObjectStreams: true, addDefaultPage: false })
    );

    if (saved.length > 0 && saved.length < originalSize) {
      // Safety: only use the re-saved file if it still parses and keeps all pages.
      try {
        const check = await PDFDocument.load(saved, { ignoreEncryption: true });
        if (check.getPageCount() === doc.getPageCount()) {
          return {
            buffer: saved,
            originalSize,
            compressedSize: saved.length,
            savedBytes: originalSize - saved.length,
          };
        }
      } catch {
        // Corrupt output from the re-save: fall through and keep the original.
      }
    }

    return { buffer, originalSize, compressedSize: originalSize, savedBytes: 0 };
  } catch {
    // Encrypted/malformed PDF: keep the original.
    return { buffer, originalSize, compressedSize: originalSize, savedBytes: 0 };
  }
}
