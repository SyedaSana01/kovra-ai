export interface ExtractedPage {
  page_number: number;
  text: string;
  section_title: string | null;
}

export interface ExtractionResult {
  pages: ExtractedPage[];
  page_count: number;
  preview: string;
  metadata: Record<string, unknown>;
}

export const SUPPORTED_EXTENSIONS: Record<string, string> = {
  ".pdf": "pdf",
  ".docx": "docx",
  ".txt": "txt",
  ".csv": "csv",
  ".md": "md",
  ".markdown": "md",
};

export function detectFileType(filename: string): string | null {
  const lower = (filename || "").toLowerCase().trim();
  for (const [ext, type] of Object.entries(SUPPORTED_EXTENSIONS)) {
    if (lower.endsWith(ext)) return type;
  }
  return null;
}

export function cleanText(raw: string): string {
  return (raw || "")
    .replace(/\r\n/g, "\n")
    .replace(/\r/g, "\n")
    .replace(/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/g, "")
    .split("\n")
    .map((line) => line.replace(/[ \t]+/g, " ").trim())
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

function extractMarkdown(text: string): ExtractionResult {
  const cleaned = cleanText(text);
  if (!cleaned) return { pages: [], page_count: 0, preview: "", metadata: {} };
  const parts = cleaned.split(/(?=^#{1,2}\s+)/m).filter((p) => p.trim());
  const pages = parts.map((part, i) => {
    const firstLine = part.split("\n", 1)[0] || "";
    const heading = firstLine.startsWith("#") ? firstLine.replace(/^#+\s*/, "").trim().slice(0, 180) : null;
    return { page_number: i + 1, text: part.trim(), section_title: heading };
  });
  return { pages, page_count: pages.length, preview: cleaned.slice(0, 2000), metadata: { sections: pages.length } };
}

function extractCsv(text: string): ExtractionResult {
  const lines = text.replace(/^\uFEFF/, "").split(/\r?\n/).filter((l) => l.trim());
  if (lines.length === 0) return { pages: [], page_count: 0, preview: "", metadata: {} };
  const parseLine = (line: string): string[] => {
    const out: string[] = [];
    let cur = "";
    let inQuotes = false;
    for (let i = 0; i < line.length; i++) {
      const ch = line[i];
      if (ch === '"') {
        if (inQuotes && line[i + 1] === '"') { cur += '"'; i++; }
        else inQuotes = !inQuotes;
      } else if (ch === "," && !inQuotes) {
        out.push(cur.trim());
        cur = "";
      } else {
        cur += ch;
      }
    }
    out.push(cur.trim());
    return out;
  };
  const headers = parseLine(lines[0]);
  const rows = lines.slice(1).map((line) => {
    const cols = parseLine(line);
    return headers.map((h, i) => `${h || `col_${i + 1}`}: ${cols[i] || ""}`).join(" | ");
  });
  const pages: ExtractedPage[] = [];
  const perPage = 25;
  for (let i = 0; i < rows.length; i += perPage) {
    const slice = rows.slice(i, i + perPage);
    pages.push({
      page_number: pages.length + 1,
      text: slice.join("\n"),
      section_title: `Rows ${i + 1}-${i + slice.length}`,
    });
  }
  return {
    pages,
    page_count: pages.length,
    preview: rows.slice(0, 12).join("\n").slice(0, 2000),
    metadata: { row_count: rows.length, columns: headers },
  };
}

function extractPlainText(text: string): ExtractionResult {
  const cleaned = cleanText(text);
  if (!cleaned) return { pages: [], page_count: 0, preview: "", metadata: {} };
  const paras = cleaned.split("\n\n");
  const pages: ExtractedPage[] = [];
  let buf: string[] = [];
  let len = 0;
  for (const p of paras) {
    if (buf.length > 0 && len + p.length > 3500) {
      pages.push({ page_number: pages.length + 1, text: buf.join("\n\n"), section_title: null });
      buf = [p];
      len = p.length;
    } else {
      buf.push(p);
      len += p.length + 2;
    }
  }
  if (buf.length > 0) {
    pages.push({ page_number: pages.length + 1, text: buf.join("\n\n"), section_title: null });
  }
  return { pages, page_count: pages.length, preview: cleaned.slice(0, 2000), metadata: {} };
}

export async function extractDocument(buffer: Buffer, fileType: string): Promise<ExtractionResult> {
  const ft = fileType.toLowerCase();
  if (ft === "md" || ft === "markdown") return extractMarkdown(buffer.toString("utf8"));
  if (ft === "csv") return extractCsv(buffer.toString("utf8"));
  if (ft === "txt") return extractPlainText(buffer.toString("utf8"));

  if (ft === "pdf") {
    const pdfParse = (await import("pdf-parse")).default;
    const data = await pdfParse(buffer);
    const cleaned = cleanText(data.text || "");
    if (!cleaned) return { pages: [], page_count: data.numpages || 0, preview: "", metadata: {} };
    // Split approximately by form-feed or page size
    const rawPages = cleaned.includes("\f")
      ? cleaned.split("\f").map((p) => p.trim()).filter(Boolean)
      : extractPlainText(cleaned).pages.map((p) => p.text);
    const pages = rawPages.map((text, idx) => ({ page_number: idx + 1, text, section_title: null }));
    return {
      pages,
      page_count: data.numpages || pages.length,
      preview: cleaned.slice(0, 2000),
      metadata: { pdf_pages: data.numpages || pages.length },
    };
  }

  if (ft === "docx") {
    const mammoth = await import("mammoth");
    const result = await mammoth.extractRawText({ buffer });
    return extractPlainText(result.value || "");
  }

  throw new Error(`Unsupported file type: ${fileType}`);
}
