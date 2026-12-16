import type { HepsiburadaStore } from "./config.js";
import { basicAuth, buildUrl, request, type Query } from "./http.js";

export const HB_SERVICES = ["listing", "oms", "mpop", "asktoseller"] as const;
export type HbService = (typeof HB_SERVICES)[number];

const HOSTS: Record<HbService, [prod: string, sit: string]> = {
  listing: ["https://listing-external.hepsiburada.com", "https://listing-external-sit.hepsiburada.com"],
  oms: ["https://oms-external.hepsiburada.com", "https://oms-external-sit.hepsiburada.com"],
  mpop: ["https://mpop.hepsiburada.com", "https://mpop-sit.hepsiburada.com"],
  asktoseller: ["https://api-asktoseller-merchant.hepsiburada.com", "https://api-asktoseller-merchant-sit.hepsiburada.com"],
};

export class HepsiburadaClient {
  constructor(private s: HepsiburadaStore) {}

  get merchantId() {
    return this.s.merchantId;
  }

  /** path içindeki {merchantId} otomatik doldurulur. */
  call(service: HbService, method: string, path: string, opts: { query?: Query; body?: unknown } = {}) {
    const host = HOSTS[service][this.s.env === "sit" ? 1 : 0];
    const p = path.replace(/\{merchantId\}/gi, this.s.merchantId);
    return request({
      method,
      url: buildUrl(host, p, opts.query),
      headers: {
        Authorization: basicAuth(this.s.merchantId, this.s.serviceKey),
        "User-Agent": this.s.userAgent,
      },
      body: opts.body,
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
}
