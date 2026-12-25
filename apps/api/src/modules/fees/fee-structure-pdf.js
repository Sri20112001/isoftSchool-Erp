import PDFDocument from "pdfkit";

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

    const left = 50;
    const right = 545;
    const textX = logo ? 130 : left;

    if (logo) {
      try {
        doc.image(logo.data, left, 50, { fit: [70, 70] });
      } catch {
        // A bad logo must not stop the document; the school name still shows.
      }
    }
    doc.fontSize(18).fillColor("#000").text(school.name, textX, 56, { width: right - textX });
    doc.fontSize(11).fillColor("#555").text("Fee structure", textX, doc.y + 2);
    doc.fontSize(11).fillColor("#000").text(`${className}   ·   Academic year ${academicYear}`, textX, doc.y + 4);

    // Table: code | fee head | amount (right-aligned to the margin)
    const tableTop = 150;
    const cols = { code: left, name: left + 80, amount: right - 130, amountWidth: 130 };
    const headerHeight = 24;
    doc.rect(left, tableTop, right - left, headerHeight).fill("#e9eef5");
    doc.fillColor("#333").fontSize(10);
    doc.text("Code", cols.code + 8, tableTop + 7, { width: 70 });
    doc.text("Fee head", cols.name, tableTop + 7, { width: 250 });
    doc.text("Amount (Rs.)", cols.amount, tableTop + 7, { width: cols.amountWidth, align: "right" });

    let y = tableTop + headerHeight;
    const rowHeight = 26;
    for (const line of lines) {
      doc.moveTo(left, y + rowHeight).lineTo(right, y + rowHeight).strokeColor("#d0d7e2").lineWidth(0.5).stroke();
      doc.fillColor("#000").fontSize(10);
      doc.text(line.code, cols.code + 8, y + 8, { width: 70 });
      doc.text(line.name, cols.name, y + 8, { width: 250 });
      doc.text(line.amount, cols.amount, y + 8, { width: cols.amountWidth, align: "right" });
      y += rowHeight;
    }

    // Total
    doc.rect(left, y, right - left, headerHeight).fill("#f4f6f9");
    doc.fillColor("#000").fontSize(11);
    doc.text("Total for the year", cols.name, y + 7, { width: 250 });
    doc.text(total, cols.amount, y + 7, { width: cols.amountWidth, align: "right" });

    doc.fontSize(8).fillColor("#777");
    doc.text(
      `Amounts are in Indian rupees. Generated ${DATE.format(generatedOn)}.`,
      left,
      y + 60,
      { width: right - left },
    );
    doc.end();
  });
}
