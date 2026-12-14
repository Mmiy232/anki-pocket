import { type Page, expect } from "@playwright/test";
export function lecture(table = false) {
  const objects = ["<< /Type /Catalog /Pages 2 0 R >>", "<< /Type /Pages /Kids [3 0 R 4 0 R] /Count 2 >>"];
  for (const n of [6, 7])
    objects.push(
      "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 400 500] /Resources << /Font << /F1 5 0 R >> >> /Contents " +
        n +
        " 0 R >>",
    );
  objects.push("<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>");
  for (const text of ["Clinical lecture", "Second chapter"]) {
    const s =
      table && text === "Clinical lecture"
        ? "BT /F1 15 Tf 30 410 Td (Name) Tj 170 0 Td (Value) Tj -170 -30 Td (Test) Tj 170 0 Td (Result) Tj ET"
        : "BT /F1 20 Tf 30 410 Td (" + text + ") Tj ET";
    objects.push("<< /Length " + s.length + " >>\nstream\n" + s + "\nendstream");
  }
  let pdf = "%PDF-1.4\n",
    xref = "xref\n0 8\n0000000000 65535 f \n";
  objects.forEach((o, i) => {
    xref += String(pdf.length).padStart(10, "0") + " 00000 n \n";
    pdf += i + 1 + " 0 obj\n" + o + "\nendobj\n";
  });
  return {
    name: "Sample.pdf",
    mimeType: "application/pdf",
    buffer: Buffer.from(pdf + xref + "trailer\n<< /Root 1 0 R /Size 8 >>\nstartxref\n" + pdf.length + "\n%%EOF"),
  };
}
export async function library(p: Page) {
  await p.goto("/");
  await p.getByRole("button", { name: "Library" }).click();
  await p.getByLabel("Folder", { exact: true }).fill("Medicine");
  await p.locator("[multiple][type=file]").setInputFiles(lecture());
  await expect(p.getByText("Sample.pdf · 2/2")).toBeVisible({ timeout: 15000 });
}
