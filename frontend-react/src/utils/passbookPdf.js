// passbookPdf.js
// Creates a printable passbook PDF (A5 pages, same layout as the on-screen passbook):
// page 1 = account details, then 12 transactions per page with a running balance.
//
// Use:    await downloadPassbookPdf({ goal, userName, entries, opened, accountNo, logoUrl })
// (jspdf is already a dependency of this project)
//
// Note: the built-in PDF fonts have no ₹ symbol, so amounts print as "Rs.".

import { saveJsPdf } from "./fileDownload.js";

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const fmtDate = (d) =>
  d ? `${String(d.getDate()).padStart(2, "0")} ${MONTHS[d.getMonth()]} ${d.getFullYear()}` : "-";
const money = (n) =>
  Number(n || 0).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

const GREEN = [31, 77, 54];
const INK = [28, 42, 77];
const RULE = [183, 205, 180];
const PAPER = [238, 243, 234];
const LABEL = [77, 107, 87];
const STAMP = [91, 58, 154];

/** Turn an image URL (e.g. your imported logo) into a PNG data URL for the PDF. */
export function toDataUrl(src, size = 160) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = "anonymous";
    img.onload = () => {
      const c = document.createElement("canvas");
      c.width = size; // shrink the big logo so the PDF stays small
      c.height = size;
      c.getContext("2d").drawImage(img, 0, 0, size, size);
      resolve(c.toDataURL("image/png"));
    };
    img.onerror = reject;
    img.src = src;
  });
}

/**
 * Build the PDF and return the jsPDF document.
 * entries: [{ date: Date, note, amount, balanceAfter }] oldest first
 * goal:    { name, purpose, targetAmount, targetDate: Date, monthlyContribution, savedAmount }
 */
export function buildPassbookPdf(
  JsPDF,
  { goal, userName, entries, opened, accountNo, logoDataUrl, rowsPerPage = 12 }
) {
  const doc = new JsPDF({ unit: "mm", format: "a5" });
  const W = 148, H = 210, L = 16, R = 138;

  const txPages = Math.max(1, Math.ceil(entries.length / rowsPerPage));
  const total = 1 + txPages;
  const last = entries[entries.length - 1];
  const balance = last ? last.balanceAfter : Number(goal.savedAmount) || 0;
  const progress = goal.targetAmount ? Math.min(100, (balance / goal.targetAmount) * 100) : 0;

  const frame = (n) => {
    if (n > 1) doc.addPage();
    doc.setFillColor(...PAPER);
    doc.rect(0, 0, W, H, "F");
    doc.setFillColor(...GREEN);
    doc.rect(0, 0, 3, H, "F"); // spine

    if (logoDataUrl) doc.addImage(logoDataUrl, "PNG", L, 9, 13, 13);
    doc.setFont("helvetica", "bold");
    doc.setFontSize(15);
    doc.setTextColor(...GREEN);
    doc.text("RupeeRise", logoDataUrl ? L + 16 : L, 18);
    doc.setFont("helvetica", "normal");
    doc.setFontSize(8.5);
    doc.text("Savings goal passbook", R, 18, { align: "right" });
    doc.setDrawColor(...GREEN);
    doc.setLineWidth(0.6);
    doc.line(L, 26, R, 26);

    doc.setFontSize(7.5);
    doc.setTextColor(...LABEL);
    doc.text(`Printed on ${fmtDate(new Date())}`, L, H - 8);
    doc.text(`Page ${n} of ${total}`, R, H - 8, { align: "right" });
  };

  /* ---------- page 1: account details ---------- */
  frame(1);
  const details = [
    ["Account holder", userName || "-"],
    ["Account number", accountNo],
    ["Opened on", fmtDate(opened)],
    ["Goal", goal.name],
    ["Purpose", goal.purpose || "Not specified"],
    ["Target amount", `Rs. ${money(goal.targetAmount)}`],
    ["Target date", fmtDate(goal.targetDate)],
    ["Monthly contribution", goal.monthlyContribution ? `Rs. ${money(goal.monthlyContribution)}` : "Not set"],
    ["Balance", `Rs. ${money(balance)} (${progress.toFixed(1)}%)`],
  ];
  let y = 36;
  details.forEach(([label, value]) => {
    doc.setFont("courier", "bold");
    doc.setFontSize(9.5);
    const lines = doc.splitTextToSize(String(value), 70);
    const h = Math.max(11, lines.length * 4.6 + 6);
    doc.setFont("helvetica", "bold");
    doc.setFontSize(8);
    doc.setTextColor(...LABEL);
    doc.text(label, L, y + 6.5);
    doc.setFont("courier", "bold");
    doc.setFontSize(9.5);
    doc.setTextColor(...INK);
    doc.text(lines, R, y + 6.5, { align: "right" });
    doc.setDrawColor(...RULE);
    doc.setLineWidth(0.2);
    doc.line(L, y + h, R, y + h);
    y += h;
  });

  /* ---------- transaction pages ---------- */
  for (let p = 1; p <= txPages; p++) {
    frame(p + 1);
    const start = (p - 1) * rowsPerPage;
    const rows = entries.slice(start, start + rowsPerPage);

    doc.setFont("helvetica", "bold");
    doc.setFontSize(7.5);
    doc.setTextColor(...GREEN);
    doc.text("Date", L, 43);
    doc.text("Particulars", L + 27, 43);
    doc.text("Amount (Rs.)", 106, 43, { align: "right" });
    doc.text("Balance (Rs.)", R, 43, { align: "right" });
    doc.setDrawColor(...GREEN);
    doc.setLineWidth(0.5);
    doc.line(L, 46, R, 46);

    let ry = 46;
    const rule = () => {
      doc.setDrawColor(...RULE);
      doc.setLineWidth(0.2);
      doc.line(L, ry + 9, R, ry + 9);
    };
    doc.setFont("courier", "bold");
    doc.setFontSize(8.5);
    doc.setTextColor(...INK);

    if (start > 0) {
      doc.text("Brought forward", L + 27, ry + 6);
      doc.text(money(entries[start - 1].balanceAfter), R, ry + 6, { align: "right" });
      rule();
      ry += 9;
    }
    rows.forEach((e) => {
      doc.text(fmtDate(e.date), L, ry + 6);
      doc.text(doc.splitTextToSize(e.note || "", 50)[0] || "", L + 27, ry + 6);
      doc.text(money(e.amount), 106, ry + 6, { align: "right" });
      doc.text(money(e.balanceAfter), R, ry + 6, { align: "right" });
      rule();
      ry += 9;
    });

    if (entries.length === 0) {
      doc.setFont("helvetica", "normal");
      doc.setFontSize(9);
      doc.setTextColor(...LABEL);
      doc.text("No entries yet. Add a contribution to see it here.", L, 58);
    }

    // stamp on the last page
    if (p === txPages && last) {
      const sx = R - 40, sy = H - 36;
      doc.setDrawColor(...STAMP);
      doc.setTextColor(...STAMP);
      doc.setLineWidth(0.5);
      doc.rect(sx, sy, 40, 18);
      doc.setLineWidth(0.2);
      doc.rect(sx + 1.2, sy + 1.2, 37.6, 15.6);
      doc.setFont("helvetica", "bold");
      doc.setFontSize(7);
      doc.text("RupeeRise", sx + 20, sy + 6, { align: "center" });
      doc.setFontSize(9);
      doc.text(fmtDate(last.date), sx + 20, sy + 11, { align: "center" });
      doc.setFontSize(7);
      doc.text("Entry posted", sx + 20, sy + 15, { align: "center" });
    }
  }

  doc.setProperties({ title: `${goal.name} passbook`, author: "RupeeRise" });
  return doc;
}

/** Build the PDF and download it (jsPDF is loaded only when needed). */
export async function downloadPassbookPdf({ logoUrl, ...data }) {
  const { jsPDF } = await import("jspdf");
  let logoDataUrl = null;
  try {
    if (logoUrl) logoDataUrl = await toDataUrl(logoUrl);
  } catch {
    /* PDF still works without the logo */
  }
  const doc = buildPassbookPdf(jsPDF, { ...data, logoDataUrl });
  const safe = String(data.goal.name).replace(/[^\w]+/g, "_");
  await saveJsPdf(doc, `${safe}_passbook.pdf`);
}
