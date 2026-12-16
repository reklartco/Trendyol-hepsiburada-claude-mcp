import type { HepsiburadaStore } from "./config.js";
import { basicAuth, buildUrl, request, type Query } from "./http.js";

export const HB_SERVICES = ["listing", "oms", "mpop", "asktoseller", "finance", "diskonto"] as const;
export type HbService = (typeof HB_SERVICES)[number];

const HOSTS: Record<HbService, [prod: string, sit: string]> = {
  listing: ["https://listing-external.hepsiburada.com", "https://listing-external-sit.hepsiburada.com"],
  oms: ["https://oms-external.hepsiburada.com", "https://oms-external-sit.hepsiburada.com"],
  mpop: ["https://mpop.hepsiburada.com", "https://mpop-sit.hepsiburada.com"],
  asktoseller: ["https://api-asktoseller-merchant.hepsiburada.com", "https://api-asktoseller-merchant-sit.hepsiburada.com"],
  finance: ["https://mpfinance-external.hepsiburada.com", "https://mpfinance-external-sit.hepsiburada.com"],
  diskonto: ["https://diskonto-external.hepsiburada.com", "https://diskonto-external-sit.hepsiburada.com"],
};

export class HepsiburadaClient {
  constructor(private s: HepsiburadaStore) {}

  get merchantId() {
    return this.s.merchantId;
  }

  /** path içindeki {merchantId} otomatik doldurulur. */
  call(service: HbService, method: string, path: string, opts: { query?: Query; body?: unknown; rawBody?: FormData } = {}) {
    const host = HOSTS[service][this.s.env === "sit" ? 1 : 0];
    const p = path.replace(/\{merchantId\}/gi, this.s.merchantId);
    return request({
      method,
      url: buildUrl(host, p, opts.query),
      headers: {
        Authorization: basicAuth(this.s.merchantId, this.s.serviceKey),
        "User-Agent": this.s.userAgent,
        // Satıcıya Sor servisi merchantId başlığını zorunlu tutar
        ...(service === "asktoseller" ? { merchantId: this.s.merchantId } : {}),
      },
      body: opts.body,
      rawBody: opts.rawBody,
      secrets: [this.s.serviceKey],
    });
  }

  // --- Listeleme (listing-external) ---
  listListings(q: Query) {
    return this.call("listing", "GET", "/listings/merchantid/{merchantId}", { query: q });
  }
  priceUpload(items: Array<{ hepsiburadaSku?: string; merchantSku?: string; price: number }>) {
    return this.call("listing", "POST", "/listings/merchantid/{merchantId}/price-uploads", { body: items });
  }
  stockUpload(items: Array<{ hepsiburadaSku?: string; merchantSku?: string; availableStock: number }>) {
    return this.call("listing", "POST", "/listings/merchantid/{merchantId}/stock-uploads", { body: items });
  }
  uploadStatus(kind: "price" | "stock" | "inventory", id: string) {
    return this.call("listing", "GET", `/listings/merchantid/{merchantId}/${kind}-uploads/id/${encodeURIComponent(id)}`);
  }

  // --- Sipariş (oms-external) ---
  listOrders(q: Query) {
    return this.call("oms", "GET", "/orders/merchantid/{merchantId}", { query: q });
  }
  getOrder(orderNumber: string) {
    return this.call("oms", "GET", `/orders/merchantid/{merchantId}/ordernumber/${encodeURIComponent(orderNumber)}`);
  }
  listPackages(q: Query) {
    return this.call("oms", "GET", "/packages/merchantid/{merchantId}", { query: q });
  }

  /** status: cancelled | paymentawaiting (sipariş) ya da shipped | delivered | undelivered | unpacked | missing-invoice (paket) */
  listByStatus(status: string, q: Query) {
    const orderSide = status === "cancelled" || status === "paymentawaiting";
    const seg = status === "unpacked" ? "status/unpacked" : status;
    return this.call("oms", "GET", `/${orderSide ? "orders" : "packages"}/merchantid/{merchantId}/${seg}`, { query: q });
  }

  // --- Komisyon, buybox, listing durumu ---
  commissions(skuList: string[]) {
    return this.call("listing", "GET", "/commissions/merchantid/{merchantId}", { query: { skuList: skuList.join(",") } });
  }
  buybox(skuList: string[]) {
    return this.call("listing", "GET", "/buybox-orders/merchantid/{merchantId}", { query: { skuList: skuList.join(",") } });
  }
  setListingActive(sku: string, active: boolean) {
    return this.call("listing", "POST", `/listings/merchantid/{merchantId}/sku/${encodeURIComponent(sku)}/${active ? "activate" : "deactivate"}`, { body: {} });
  }

  // --- Muhasebe ---
  transactions(q: Query) {
    return this.call("finance", "GET", "/transactions/merchantid/{merchantId}", { query: q });
  }

  // --- Talep / iade ---
  listClaims(status: string | undefined, q: Query) {
    return this.call("oms", "GET", status ? `/claims/merchantId/{merchantId}/status/${encodeURIComponent(status)}` : "/claims/merchantId/{merchantId}", { query: q });
  }
  claimAction(claimNumber: string, action: "accept" | "reject" | "preapprovalconfirm", body: unknown) {
    return this.call("oms", "POST", `/claims/number/${encodeURIComponent(claimNumber)}/${action}`, { body });
  }

  // --- Satıcıya Sor ---
  listQuestions(q: Query) {
    return this.call("asktoseller", "GET", "/api/v1.0/issues", { query: q });
  }
  getQuestion(number: string) {
    return this.call("asktoseller", "GET", `/api/v1.0/issues/${encodeURIComponent(number)}`);
  }
  questionCount(q: Query) {
    return this.call("asktoseller", "GET", "/api/v1.0/issues/count", { query: q });
  }
  answerQuestion(number: string, answer: string) {
    const fd = new FormData();
    fd.append("Answer", answer);
    return this.call("asktoseller", "POST", `/api/v1.0/issues/${encodeURIComponent(number)}/answer`, { rawBody: fd });
  }

  // --- Katalog ---
  catalogProducts(q: Query) {
    return this.call("mpop", "GET", "/product/api/products/all-products-of-merchant/{merchantId}", { query: q });
  }
  catalogStatus(merchantSkuList: string[]) {
    return this.call("mpop", "POST", "/product/api/products/check-product-status", {
      query: { version: 1 },
      body: [{ merchant: this.s.merchantId, merchantSkuList }],
    });
  }

  // --- Satıcı kampanyaları (sepet indirimi) ---
  selfCampaign(view: "discounts" | "discount" | "budgets" | "limits" | "categories", q: Query & { campaignId?: string }) {
    const { campaignId, ...rest } = q as any;
    const path =
      view === "categories" ? "/categories/{merchantId}" : view === "discount" ? `/self-campaign/{merchantId}/discount/${encodeURIComponent(campaignId)}` : `/self-campaign/{merchantId}/${view}`;
    return this.call("diskonto", "GET", path, { query: rest });
  }
  selfCampaignWrite(kind: "percent-discount" | "tl-discount" | "xy-discount" | "cancel-discount", body: unknown) {
    return this.call("diskonto", "POST", `/self-campaign/{merchantId}/${kind}`, { body });
  }
}
