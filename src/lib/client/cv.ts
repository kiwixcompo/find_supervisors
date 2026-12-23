"use client";

// CV text extraction in the browser. Files never leave the device at this step.

export const MAX_CV_BYTES = 5 * 1024 * 1024;

export async function extractTextFromFile(file: File): Promise<string> {
  if (file.size > MAX_CV_BYTES) {
    throw new Error("The file is larger than 5 MB. Use a smaller CV file.");
  }
  const name = file.name.toLowerCase();
  const type = file.type.toLowerCase();
  if (name.endsWith(".pdf") || type === "application/pdf") return extractPdf(file);
  if (name.endsWith(".docx") || type.includes("wordprocessingml")) return extractDocx(file);
  if (name.endsWith(".txt") || name.endsWith(".md") || type.startsWith("text/")) {
    return normalizeText(await file.text());
  }
  if (name.endsWith(".doc")) {
    throw new Error("Old .doc files are not supported. Save the CV as PDF or DOCX.");
  }
  throw new Error("Unsupported file type. Use PDF, DOCX, or TXT.");
}

function normalizeText(raw: string): string {
  return raw
    .replace(/\r\n/g, "\n")
    .replace(/[ \t]+/g, " ")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

async function extractPdf(file: File): Promise<string> {
  let pdfjs: typeof import("pdfjs-dist");
  try {
    pdfjs = await import("pdfjs-dist");
  } catch {
    throw new Error("The PDF reader failed to load. Try a TXT or DOCX file.");
  }
  try {
    pdfjs.GlobalWorkerOptions.workerSrc = new URL("pdfjs-dist/build/pdf.worker.min.mjs", import.meta.url).toString();
  } catch {
    /* some bundlers inline the worker */
  }
  const data = new Uint8Array(await file.arrayBuffer());
  const doc = await pdfjs.getDocument({ data, useWorkerFetch: false, isEvalSupported: false }).promise;
  const parts: string[] = [];
  const maxPages = Math.min(doc.numPages, 12);
  for (let i = 1; i <= maxPages; i += 1) {
    const page = await doc.getPage(i);
    const content = await page.getTextContent();
    const text = content.items
      .map((item) => ("str" in item ? item.str : ""))
      .join(" ")
      .replace(/\s+/g, " ")
      .trim();
    if (text) parts.push(text);
  }
  const out = normalizeText(parts.join("\n"));
  if (out.length < 40) {
    throw new Error("Almost no text came out of this PDF. It may be a scanned image. Try a different file or paste keywords in Settings.");
  }
  return out;
}

async function extractDocx(file: File): Promise<string> {
  try {
    const mammoth = await import("mammoth");
    const result = await mammoth.extractRawText({ arrayBuffer: await file.arrayBuffer() });
    const out = normalizeText(result.value || "");
    if (out.length < 40) {
      throw new Error("Almost no text came out of this DOCX file.");
    }
    return out;
  } catch (err) {
    if (err instanceof Error && /Almost no text/.test(err.message)) throw err;
    throw new Error("Could not read this DOCX file. Save it as PDF or TXT and try again.");
  }
}

/** Remove phone numbers, emails, and street addresses before any AI call. */
export function scrubPersonalInfo(text: string): string {
  return text
    .replace(/[\w.+-]+@[\w-]+\.[\w.-]+/g, "[email removed]")
    .replace(/\+?\d[\d\s().-]{8,}\d/g, (m) => (m.replace(/\D/g, "").length >= 9 ? "[phone removed]" : m))
    .replace(
      /^\s*\d{1,5}\s+[A-Z][\w.-]+(?:\s+[A-Z][\w.-]+)*\s+(?:Street|St\.?|Road|Rd\.?|Avenue|Ave\.?|Lane|Ln\.?|Drive|Dr\.?|Boulevard|Blvd\.?|Way|Court|Ct\.?)\b.*$/gim,
      "[address removed]",
    )
    .replace(/[ \t]{2,}/g, " ")
    .trim();
}
