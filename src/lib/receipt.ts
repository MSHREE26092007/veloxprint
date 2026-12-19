import { PDFDocument, StandardFonts, rgb } from "pdf-lib";
import { BINDING_LABELS, PAPER_LABELS } from "./pricing";
import type { Order, OrderItem } from "@/types/print";

// Keep personal details, filenames, storage paths, pass credentials and bank references out of the receipt.
type ReceiptOrder = Pick<Order, "paymentStatus" | "orderNumber" | "fulfillmentType" | "createdAt" | "totalAmount"> & {
  items: Pick<OrderItem, "itemTotal" | "billablePages" | "copies" | "paperType" | "binding" | "colorMode" | "sides">[];
};

const formatAmount = (paise: number) =>
  (paise / 100).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

/** Historical orders have line totals and one final charge. Never reprice them with today's rate card. */
export async function paymentReceipt(order: ReceiptOrder) {
  if (order.paymentStatus !== "paid") throw new Error("Payment has not been confirmed.");
  const amounts = order.items.map(item => Math.round(item.itemTotal * 100));
  const subtotal = amounts.reduce((total, item) => total + item, 0);
  const total = Math.round(order.totalAmount * 100);
  const date = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Asia/Kolkata", day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit",
  }).format(new Date(order.createdAt));
  const doc = await PDFDocument.create();
  doc.setTitle(`VeloxPrint receipt ${order.orderNumber}`);
  doc.setAuthor("VeloxPrint");
  const body = await doc.embedFont(StandardFonts.Helvetica);
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);
  const ink = rgb(.08, .12, .21), muted = rgb(.31, .36, .45), brand = rgb(.31, .27, .89);
  const tint = rgb(.94, .95, 1), rule = rgb(.87, .89, .94), green = rgb(.02, .43, .33);

  // A regular order fits on one A4 page, even with the maximum of 20 documents.
  const page = doc.addPage([595, 842]);
  function line(label: string, x: number, y: number, size = 10, font = body, color = ink, right = false) {
    const offset = right ? font.widthOfTextAtSize(label, size) : 0;
    page.drawText(label, { x: x - offset, y, size, font, color });
  }
  function divider(y: number) {
    page.drawLine({ start: { x: 40, y }, end: { x: 555, y }, color: rule, thickness: .8 });
  }

  page.drawRectangle({ x: 0, y: 834, width: 595, height: 8, color: brand });
  line("VeloxPrint", 40, 787, 19, bold, brand);
  line("PAYMENT CONFIRMED", 555, 789, 10, bold, green, true);
  line("Payment receipt", 40, 745, 25, bold);
  line(order.orderNumber, 555, 746, 14, bold, ink, true);
  line(`Ordered ${date} IST`, 40, 722, 11, body, muted);
  line(order.fulfillmentType === "pickup" ? "Shop pickup" : "Delivery", 555, 722, 11, body, muted, true);

  page.drawRectangle({ x: 40, y: 671, width: 515, height: 30, color: tint });
  line("PRINT SETTINGS", 50, 682, 9, bold, brand);
  line("PAGES", 330, 682, 9, bold, brand, true);
  line("COPIES", 399, 682, 9, bold, brand, true);
  line("AMOUNT (INR)", 545, 682, 9, bold, brand, true);
  let y = 652;
  order.items.forEach((item, index) => {
    const paper = PAPER_LABELS[item.paperType];
    const finish = BINDING_LABELS[item.binding];
    const settings = [paper, item.colorMode === "color" ? "Color" : "B&W", item.sides === "double" ? "Duplex" : "Single", finish];
    line(settings.join(" / "), 50, y, 9);
    line(String(item.billablePages), 330, y, 10, body, ink, true);
    line(String(item.copies), 399, y, 10, body, ink, true);
    line(formatAmount(amounts[index]), 545, y, 10, bold, ink, true);
    divider(y - 8);
    y -= 23;
  });
  y -= 10;
  line("Printing and finishing", 50, y, 11, body, muted);
  line(formatAmount(subtotal), 545, y, 11, body, ink, true);
  if (total !== subtotal) {
    y -= 20;
    line(order.fulfillmentType === "delivery" ? "Delivery and applicable GST" : "Applicable GST", 50, y, 11, body, muted);
    line(formatAmount(total - subtotal), 545, y, 11, body, ink, true);
  }
  page.drawRectangle({ x: 40, y: y - 55, width: 515, height: 39, color: tint });
  line("Total paid", 50, y - 41, 14, bold, brand);
  line(`INR ${formatAmount(total)}`, 545, y - 41, 15, bold, brand, true);
  divider(80);
  line("For a tax invoice, contact the print shop with your order number.", 40, 60, 10, body, muted);
  line("VeloxPrint", 555, 60, 10, bold, brand, true);
  return new Blob([new Uint8Array(await doc.save())], { type: "application/pdf" });
}
