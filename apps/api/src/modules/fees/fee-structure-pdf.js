import PDFDocument from "pdfkit";
import { schoolDetailLines } from "../school/school-details.js";

const DATE = new Intl.DateTimeFormat("en-IN", { day: "2-digit", month: "short", year: "numeric", timeZone: "Asia/Kolkata" });

/**
 * A4 fee structure for one class and year: each fee head with its amount, and the total.
 * Pure: takes plain data (amounts already formatted as "1500.00") and returns a Buffer.
 * lines: [{ code, name, amount }], total: string.
 */
export function renderFeeStructurePdf({ school, academicYear, className, lines, total, logo, generatedOn = new Date() }) {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ size: "A4", margin: 50, info: { Title: `Fee structure ${className} ${academicYear}` } });
    const chunks = [];
    doc.on("data", (c) => chunks.push(c));
    doc.on("end", () => resolve(Buffer.concat(chunks)));
    doc.on("error", reject);

    const ACCENT = "#1f4e79";
    const INK = "#1d2430";
    const MUTED = "#6b7280";
    const RULE = "#d7dde6";
    const STRIPE = "#f5f7fa";
    const left = 50;
    const right = 545;
    const textX = logo ? 135 : left;

    // Header band
    doc.rect(0, 0, 595, 8).fill(ACCENT);
    if (logo) {
      try {
        doc.image(logo.data, left, 40, { fit: [72, 72] });
      } catch {
        // A bad logo must not stop the document; the school name still shows.
      }
    }
    doc.fillColor(INK).font("Helvetica-Bold").fontSize(20).text(school.name, textX, 44, { width: right - textX });
    doc.font("Helvetica").fontSize(11).fillColor(ACCENT).text("FEE STRUCTURE", textX, doc.y + 4, { characterSpacing: 1.5 });
    doc.font("Helvetica").fontSize(8.5).fillColor(MUTED);
    for (const line of schoolDetailLines(school)) doc.text(line, textX, doc.y + 2, { width: right - textX });
    const factsY = Math.max(135, doc.y + 18);

    // Class and year, as two labelled facts
    const fact = (x, label, value) => {
      doc.font("Helvetica").fontSize(8).fillColor(MUTED).text(label.toUpperCase(), x, factsY, { characterSpacing: 0.8 });
      doc.font("Helvetica-Bold").fontSize(12).fillColor(INK).text(value, x, factsY + 12);
    };
    fact(left, "Class", className);
    fact(left + 220, "Academic year", academicYear);
    doc.moveTo(left, factsY + 40).lineTo(right, factsY + 40).strokeColor(ACCENT).lineWidth(1.5).stroke();

    // Table: code | fee head | amount
    const tableTop = factsY + 55;
    const cols = { code: left + 10, name: left + 85, amount: right - 150, amountWidth: 140 };
    const headerHeight = 26;
    const rowHeight = 30;
    doc.rect(left, tableTop, right - left, headerHeight).fill(ACCENT);
    doc.font("Helvetica-Bold").fontSize(9).fillColor("#ffffff");
    doc.text("CODE", cols.code, tableTop + 9, { width: 70, characterSpacing: 0.6 });
    doc.text("FEE HEAD", cols.name, tableTop + 9, { width: 250, characterSpacing: 0.6 });
    doc.text("AMOUNT (RS.)", cols.amount, tableTop + 9, { width: cols.amountWidth, align: "right", characterSpacing: 0.6 });

    let y = tableTop + headerHeight;
    lines.forEach((line, i) => {
      if (i % 2 === 1) doc.rect(left, y, right - left, rowHeight).fill(STRIPE);
      doc.font("Helvetica").fontSize(10).fillColor(MUTED).text(line.code, cols.code, y + 10, { width: 70 });
      doc.fillColor(INK).text(line.name, cols.name, y + 10, { width: 250 });
      doc.font("Helvetica-Bold").text(line.amount, cols.amount, y + 10, { width: cols.amountWidth, align: "right" });
      y += rowHeight;
    });
    doc.moveTo(left, y).lineTo(right, y).strokeColor(RULE).lineWidth(0.5).stroke();

    // Total, set apart by a rule above it
    const totalY = y + 10;
    doc.moveTo(left, totalY).lineTo(right, totalY).strokeColor(ACCENT).lineWidth(1).stroke();
    doc.font("Helvetica-Bold").fontSize(12).fillColor(INK).text("Total for the year", cols.name, totalY + 12, { width: 250 });
    doc.fillColor(ACCENT).text(total, cols.amount, totalY + 12, { width: cols.amountWidth, align: "right" });

    // Footer
    const footerY = 760;
    doc.moveTo(left, footerY).lineTo(right, footerY).strokeColor(RULE).lineWidth(0.5).stroke();
    doc.font("Helvetica").fontSize(8).fillColor(MUTED).text(
      `Amounts are in Indian rupees.   Generated ${DATE.format(generatedOn)}.`,
      left,
      footerY + 8,
      { width: right - left },
    );
    doc.end();
  });
}
