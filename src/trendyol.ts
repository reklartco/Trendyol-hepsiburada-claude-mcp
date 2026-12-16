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
  listProducts(q: Query) {
    return this.call("GET", "/product/sellers/{sellerId}/products", { query: q });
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
    return this.call("GET", `/product/product-categories/${categoryId}/attributes`);
  }

  // --- Sipariş ---
  listOrders(q: Query) {
    return this.call("GET", "/order/sellers/{sellerId}/orders", { query: q });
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
}
