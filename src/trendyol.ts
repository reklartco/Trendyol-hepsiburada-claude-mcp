import type { TrendyolStore } from "./config.js";
import { basicAuth, buildUrl, request, type Query } from "./http.js";

export class TrendyolClient {
  constructor(private s: TrendyolStore) {}

  get sellerId() {
    return this.s.sellerId;
  }

  private base() {
    return this.s.env === "stage" ? "https://stageapigw.trendyol.com/integration" : "https://apigw.trendyol.com/integration";
  }

  /** path: /integration sonrasındaki kısım, örn. "/order/sellers/{sellerId}/orders". {sellerId} otomatik doldurulur. */
  call(method: string, path: string, opts: { query?: Query; body?: unknown } = {}) {
    const p = path.replace(/\{sellerId\}/g, this.s.sellerId).replace(/^\/?integration(?=\/)/, "");
    return request({
      method,
      url: buildUrl(this.base(), p, opts.query),
      headers: {
        Authorization: basicAuth(this.s.apiKey, this.s.apiSecret),
        "User-Agent": this.s.userAgent || `${this.s.sellerId} - SelfIntegration`,
      },
      body: opts.body,
      secrets: [this.s.apiKey, this.s.apiSecret],
    });
  }

  // --- Ürün ---
  /**
   * Ürün V2 filtreleme (V1 /products 15.10.2026'da kapandı).
   * approved=false → onaysız ürünler; aksi halde onaylı ürünler.
   * onSale/archived → V2 "status" (onSale, notOnSale, archived).
   */
  listProducts(q: Query & { approved?: boolean; onSale?: boolean; archived?: boolean }) {
    const { approved, onSale, archived, ...rest } = q as any;
    const query: Query = { ...rest };
    if (query.size !== undefined) query.size = Math.min(Number(query.size), 100);
    if (archived) query.status = "archived";
    else if (onSale === true) query.status = "onSale";
    else if (onSale === false) query.status = "notOnSale";
    const path = approved === false ? "/product/sellers/{sellerId}/products/unapproved" : "/product/sellers/{sellerId}/products/approved";
    return this.call("GET", path, { query });
  }
  productBase(barcode: string) {
    return this.call("GET", `/product/sellers/{sellerId}/product/${encodeURIComponent(barcode)}`);
  }
  updateAudits(contentId: number, q: Query) {
    return this.call("GET", `/product/sellers/{sellerId}/products/${contentId}/update-audits`, { query: q });
  }
  buybox(barcodes: string[]) {
    return this.call("POST", "/product/sellers/{sellerId}/products/buybox-information", { body: { barcodes } });
  }
  /** kind: content (onaylı içerik), variant (onaylı varyant), delivery (teslimat), unapproved (onaysız ürün) */
  bulkUpdate(kind: "content" | "variant" | "delivery" | "unapproved", items: unknown[]) {
    const path = { content: "content-bulk-update", variant: "variant-bulk-update", delivery: "delivery-info-bulk-update", unapproved: "unapproved-bulk-update" }[kind];
    return this.call("POST", `/product/sellers/{sellerId}/products/${path}`, { body: { items } });
  }
  archive(items: Array<{ barcode: string; archived: boolean }>) {
    return this.call("PUT", "/product/sellers/{sellerId}/products/archive-state", { body: { items } });
  }
  unlock(barcodes: string[]) {
    return this.call("PUT", "/product/sellers/{sellerId}/products/unlock", { body: { items: barcodes.map((barcode) => ({ barcode })) } });
  }
  deleteProducts(barcodes: string[]) {
    return this.call("DELETE", "/product/sellers/{sellerId}/products", { body: { items: barcodes.map((barcode) => ({ barcode })) } });
  }
  categoryAttributeValues(categoryId: number, attributeId: number, q: Query) {
    return this.call("GET", `/product/categories/${categoryId}/attributes/${attributeId}/values`, { query: q });
  }
  cargoProviders() {
    return this.call("GET", "/product/lookup/cargo-providers");
  }
  addresses() {
    return this.call("GET", "/sellers/{sellerId}/addresses");
  }
  /** Onaylı ürünlerin yalnız stok ve fiyatı (V2) */
  listInventoryAndPrice(q: Query) {
    return this.call("GET", "/product/sellers/{sellerId}/products/approved/inventory-and-price", { query: q });
  }
  updatePriceInventory(items: Array<{ barcode: string; quantity?: number; salePrice?: number; listPrice?: number }>) {
    return this.call("POST", "/inventory/sellers/{sellerId}/products/price-and-inventory", { body: { items } });
  }
  batchResult(batchRequestId: string) {
    return this.call("GET", `/product/sellers/{sellerId}/products/batch-requests/${encodeURIComponent(batchRequestId)}`);
  }
  brands(q: Query) {
    return this.call("GET", "/product/brands", { query: q });
  }
  categories() {
    return this.call("GET", "/product/product-categories");
  }
  categoryAttributes(categoryId: number) {
    return this.call("GET", `/product/categories/${categoryId}/attributes`);
  }

  // --- Sipariş ---
  /** Order V2 (V1 /orders 15.10.2026'da kullanım dışı). En fazla 1 ay geriye, aralık en fazla 2 hafta, size ≤ 200. */
  listOrders(q: Query) {
    return this.call("GET", "/order/sellers/{sellerId}/v2/orders", { query: q });
  }
  /** Cursor tabanlı akış (büyük taramalar için) */
  ordersStream(q: Query) {
    return this.call("GET", "/order/sellers/{sellerId}/orders/stream", { query: q });
  }
  updateTrackingNumber(packageId: number, body: unknown) {
    return this.call("PUT", `/order/sellers/{sellerId}/shipment-packages/${packageId}/tracking-details`, { body });
  }
  unsupplied(packageId: number, body: unknown) {
    return this.call("PUT", `/order/sellers/{sellerId}/shipment-packages/${packageId}/items/unsupplied`, { body });
  }
  splitPackage(packageId: number, body: unknown) {
    return this.call("POST", `/order/sellers/{sellerId}/shipment-packages/${packageId}/split`, { body });
  }
  approveClaim(claimId: string, body: unknown) {
    return this.call("PUT", `/order/sellers/{sellerId}/claims/${encodeURIComponent(claimId)}/items/approve`, { body });
  }
  rejectClaim(claimId: string, query: Query) {
    return this.call("POST", `/order/sellers/{sellerId}/claims/${encodeURIComponent(claimId)}/issue`, { query });
  }
  claimIssueReasons() {
    return this.call("GET", "/order/claim-issue-reasons");
  }
  claimAudit(claimItemId: string) {
    return this.call("GET", `/order/sellers/{sellerId}/claims/items/${encodeURIComponent(claimItemId)}/audit`);
  }
  updatePackageStatus(packageId: number, body: unknown) {
    return this.call("PUT", `/order/sellers/{sellerId}/shipment-packages/${packageId}`, { body });
  }
  listClaims(q: Query) {
    return this.call("GET", "/order/sellers/{sellerId}/claims", { query: q });
  }

  // --- Soru & Cevap ---
  listQuestions(q: Query) {
    return this.call("GET", "/qna/sellers/{sellerId}/questions/filter", { query: q });
  }
  answerQuestion(questionId: number, text: string) {
    return this.call("POST", `/qna/sellers/{sellerId}/questions/${questionId}/answers`, { body: { text } });
  }

  // --- Finans ---
  settlements(q: Query) {
    return this.call("GET", "/finance/che/sellers/{sellerId}/settlements", { query: q });
  }
  otherFinancials(q: Query) {
    return this.call("GET", "/finance/che/sellers/{sellerId}/otherfinancials", { query: q });
  }
  cargoInvoiceItems(invoiceSerialNumber: string, q: Query) {
    return this.call("GET", `/finance/che/sellers/{sellerId}/cargo-invoice/${encodeURIComponent(invoiceSerialNumber)}/items`, { query: q });
  }
  compensations(q: Query) {
    return this.call("GET", "/tex/compensation/sellers/{sellerId}/tickets", { query: q });
  }

  // --- Webhook ---
  webhooks() {
    return this.call("GET", "/webhook/sellers/{sellerId}/webhooks");
  }
  webhook(method: "POST" | "PUT" | "DELETE", id: string | undefined, body?: unknown, suffix = "") {
    const p = "/webhook/sellers/{sellerId}/webhooks" + (id ? `/${encodeURIComponent(id)}` : "") + suffix;
    return this.call(method, p, { body });
  }
}
