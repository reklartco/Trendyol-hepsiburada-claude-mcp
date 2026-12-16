/** Trendyol için ek araçlar: ürün yönetimi, buybox, finans, iade işlemleri, webhook, analiz. */
import { z } from "zod";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { TrendyolClient } from "./trendyol.js";
import type { Store } from "./config.js";
import { buyboxReport, compactPackage, fetchTrendyolPackages, salesReport } from "./analysis.js";

export type Ctx = {
  run: (fn: () => Promise<unknown>) => Promise<any>;
  getStore: (id: string, platform: Store["platform"]) => Store;
  requireWrite: (s: Store) => void;
  ty: (id: string) => TrendyolClient;
  toMs: (v?: string | number) => number | undefined;
  storeArg: (p: string) => z.ZodString;
  READ: Record<string, boolean>;
  WRITE: Record<string, boolean>;
};

const DESTRUCTIVE = { readOnlyHint: false, destructiveHint: true, openWorldHint: true };

export function registerTrendyolExtras(server: McpServer, x: Ctx) {
  const { run, getStore, requireWrite, ty, toMs, storeArg, READ, WRITE } = x;
  const store = storeArg("Trendyol");
  const writeTy = (id: string) => {
    requireWrite(getStore(id, "trendyol"));
    return ty(id);
  };
  const range = (from?: string | number, to?: string | number, defDays = 7) => {
    const end = to !== undefined && to !== "" ? toMs(typeof to === "string" && !/T|\s/.test(to) ? `${to}T23:59:59+03:00` : to)! : Date.now();
    const start = from !== undefined && from !== "" ? toMs(from)! : end - defDays * 86_400_000;
    return { start, end };
  };

  // ---------- analiz ----------
  server.registerTool(
    "trendyol_sales_report",
    {
      title: "Trendyol satış ve kampanya raporu",
      description:
        "Belirtilen tarih aralığındaki siparişleri (sipariş tarihine göre) sunucuda toplayıp özetler: ciro, adet, iptal oranı, günlük dağılım, en çok satan ürünler, kampanya bazında satış (salesCampaignId) ve indirimin satıcı mı Trendyol mu tarafından karşılandığı, tahmini komisyon. Kişisel veri döndürmez. Trendyol en fazla ~1 ay geriye izin verir. Öneri hazırlamak için önce bu aracı kullanın.",
      inputSchema: {
        store,
        startDate: z.union([z.string(), z.number()]).optional().describe("Varsayılan: 7 gün önce. Örn. '2026-12-01'"),
        endDate: z.union([z.string(), z.number()]).optional().describe("Varsayılan: şimdi"),
        top: z.number().int().min(1).max(100).optional().describe("Listelerde kaç satır (varsayılan 15)"),
      },
      annotations: READ,
    },
    ({ store: id, startDate, endDate, top }) =>
      run(async () => {
        const { start, end } = range(startDate, endDate);
        const { packages, truncatedBefore } = await fetchTrendyolPackages(ty(id), start, end);
        return {
          period: { from: new Date(start + 3 * 3600_000).toISOString().slice(0, 16), to: new Date(end + 3 * 3600_000).toISOString().slice(0, 16) },
          ...(truncatedBefore ? { warning: `Trendyol yalnız son ~1 ayı veriyor; ${truncatedBefore} öncesi dahil değil.` } : {}),
          ...salesReport(packages, { top }),
        };
      }),
  );

  server.registerTool(
    "trendyol_buybox_report",
    {
      title: "Trendyol buybox raporu",
      description:
        "Ürünlerin buybox durumunu kendi fiyatınızla karşılaştırır: buybox sırası, buybox fiyatı, fark (TL ve %), rakip satıcı olup olmadığı, stok. barcodes verilmezse son 14 günde en çok satan barkodlar (en fazla 'limit') kontrol edilir. Buybox'ı kaybedilen ürünleri fark yüzdesine göre sıralar.",
      inputSchema: {
        store,
        barcodes: z.array(z.string()).max(200).optional(),
        limit: z.number().int().min(1).max(200).optional().describe("barcodes yoksa kaç çok satan kontrol edilsin (varsayılan 40)"),
      },
      annotations: READ,
    },
    ({ store: id, barcodes, limit }) =>
      run(async () => {
        const c = ty(id);
        let list = barcodes;
        if (!list?.length) {
          const now = Date.now();
          const { packages } = await fetchTrendyolPackages(c, now - 14 * 86_400_000, now);
          list = salesReport(packages, { top: limit ?? 40 }).topProducts.map((p) => p.barcode).filter(Boolean);
        }
        return buyboxReport(c, list);
      }),
  );

  // ---------- ürün ----------
  server.registerTool(
    "trendyol_product_details",
    {
      title: "Trendyol ürün ayrıntısı",
      description:
        "view=base: barkodun temel durum bilgisi (onay, satış, kilit, arşiv). view=inventory: onaylı ürünlerin yalnız stok/fiyatı (barcode, barcodes virgüllü en fazla 50, stockCode, productMainId, status filtreleri). view=audits: contentId'nin içerik güncelleme denetim sonuçları (reddedilme nedenleri dahil).",
      inputSchema: {
        store,
        view: z.enum(["base", "inventory", "audits"]),
        barcode: z.string().optional(),
        barcodes: z.string().optional().describe("virgülle ayrılmış, en fazla 50"),
        stockCode: z.string().optional(),
        productMainId: z.string().optional(),
        contentId: z.number().int().optional(),
        status: z.enum(["archived", "blacklisted", "locked", "onSale", "notOnSale"]).optional(),
        page: z.number().int().min(0).optional(),
        size: z.number().int().min(1).max(100).optional(),
        nextPageToken: z.string().optional(),
      },
      annotations: READ,
    },
    ({ store: id, view, contentId, barcode, page, size, ...q }) =>
      run(async () => {
        const c = ty(id);
        if (view === "base") {
          if (!barcode) throw new Error("view=base için barcode gerekli");
          return c.productBase(barcode);
        }
        if (view === "audits") {
          if (!contentId) throw new Error("view=audits için contentId gerekli");
          return c.updateAudits(contentId, { page: page ?? 0, size: size ?? 20 });
        }
        return c.listInventoryAndPrice({ ...q, barcode, page: page ?? 0, size: size ?? 50 });
      }),
  );

  server.registerTool(
    "trendyol_update_products",
    {
      title: "Trendyol ürün içeriği güncelle",
      description: [
        "Ürün bilgilerini toplu günceller (istek başına en fazla 1000). Dönen batchRequestId ile trendyol_get_batch_result, içerik için ayrıca trendyol_product_details view=audits kontrol edilmelidir. Mağazada allowWrite gerekir.",
        "kind=content (onaylı ürün içeriği): items[{contentId, title?, description?, images?[{url}] (en fazla 8), attributes?[{attributeId, attributeValueIds? | attributeValue?}]}]. Özellik güncellenecekse TÜM özellikler gönderilmelidir. İçerik değişikliği Trendyol onayına düşer.",
        "kind=variant (onaylı varyant): items[{barcode, stockCode, vatRate, shipmentAddressId, returningAddressId, dimensionalWeight, lotNumber?, locationBasedDelivery?}] — kısmi güncelleme yok, tüm alanlar gönderilir.",
        "kind=delivery: items[{barcode, deliveryOptions:{deliveryDuration, fastDeliveryType?}}].",
        "kind=unapproved (onaysız ürün): items[{barcode, title, description, productMainId, brandId, categoryId, stockCode, dimensionalWeight, vatRate, images, attributes, ...}].",
      ].join(" "),
      inputSchema: {
        store,
        kind: z.enum(["content", "variant", "delivery", "unapproved"]),
        items: z.array(z.record(z.string(), z.unknown())).min(1).max(1000),
      },
      annotations: WRITE,
    },
    ({ store: id, kind, items }) => run(async () => writeTy(id).bulkUpdate(kind, items)),
  );

  server.registerTool(
    "trendyol_product_state",
    {
      title: "Trendyol ürün arşiv / kilit / silme",
      description:
        "action=archive veya unarchive: ürünleri arşive alır/çıkarır (satıştan kalkar/geri gelir). action=unlock: fiyat hatası, tedarik edememe gibi nedenlerle kilitlenen ürünlerin kilidini kaldırır. action=delete: ürünü Trendyol'dan SİLER (geri alınamaz; onay bekleyen ya da 1 günden uzun süredir arşivde olan ürünler). Kullanıcıdan açık onay almadan çağırmayın. Mağazada allowWrite gerekir.",
      inputSchema: {
        store,
        action: z.enum(["archive", "unarchive", "unlock", "delete"]),
        barcodes: z.array(z.string()).min(1).max(1000),
      },
      annotations: DESTRUCTIVE,
    },
    ({ store: id, action, barcodes }) =>
      run(async () => {
        const c = writeTy(id);
        if (action === "unlock") return c.unlock(barcodes);
        if (action === "delete") return c.deleteProducts(barcodes);
        return c.archive(barcodes.map((barcode) => ({ barcode, archived: action === "archive" })));
      }),
  );

  // ---------- sipariş işlemleri ----------
  server.registerTool(
    "trendyol_package_action",
    {
      title: "Trendyol paket işlemleri",
      description:
        "action=tracking: kargo takip numarası bildirir (body: {trackingNumber}; satıcı anlaşmalı kargo, paket Picking durumunda olmalı). action=unsupplied: paketteki kalemleri TEDARİK EDEMEME ile iptal eder (body: {lines:[{lineId, quantity}], reasonId}; müşteri siparişi iptal olur, satıcı puanını etkiler — mutlaka kullanıcı onayı alın). action=split: paketi böler (body: {orderLineIds:[...]} veya Trendyol belgesindeki biçim). Mağazada allowWrite gerekir.",
      inputSchema: {
        store,
        action: z.enum(["tracking", "unsupplied", "split"]),
        packageId: z.number().int(),
        body: z.record(z.string(), z.unknown()),
      },
      annotations: DESTRUCTIVE,
    },
    ({ store: id, action, packageId, body }) =>
      run(async () => {
        const c = writeTy(id);
        if (action === "tracking") return c.updateTrackingNumber(packageId, body);
        if (action === "unsupplied") return c.unsupplied(packageId, body);
        return c.splitPackage(packageId, body);
      }),
  );

  server.registerTool(
    "trendyol_claim_info",
    {
      title: "Trendyol iade ayrıntıları",
      description: "view=reasons: iade reddetme nedenleri (claimIssueReasonId listesi). view=audit: bir iade kaleminin (claimItemId) durum geçmişi.",
      inputSchema: { store, view: z.enum(["reasons", "audit"]), claimItemId: z.string().optional() },
      annotations: READ,
    },
    ({ store: id, view, claimItemId }) =>
      run(async () => {
        const c = ty(id);
        if (view === "reasons") return c.claimIssueReasons();
        if (!claimItemId) throw new Error("view=audit için claimItemId gerekli");
        return c.claimAudit(claimItemId);
      }),
  );

  server.registerTool(
    "trendyol_claim_action",
    {
      title: "Trendyol iade onayla / reddet",
      description:
        "action=approve: depoya ulaşan iadeyi onaylar (claimLineItemIdList). action=reject: iade için itiraz/ret talebi açar (claimIssueReasonId, claimItemIdList, description). İkisi de müşteriye yansır; kullanıcı onayı alın. Mağazada allowWrite gerekir.",
      inputSchema: {
        store,
        action: z.enum(["approve", "reject"]),
        claimId: z.string(),
        claimLineItemIdList: z.array(z.string()).optional().describe("approve için"),
        claimIssueReasonId: z.number().int().optional().describe("reject için (trendyol_claim_info view=reasons)"),
        claimItemIdList: z.array(z.string()).optional().describe("reject için"),
        description: z.string().optional(),
      },
      annotations: DESTRUCTIVE,
    },
    ({ store: id, action, claimId, claimLineItemIdList, claimIssueReasonId, claimItemIdList, description }) =>
      run(async () => {
        const c = writeTy(id);
        if (action === "approve") {
          if (!claimLineItemIdList?.length) throw new Error("approve için claimLineItemIdList gerekli");
          return c.approveClaim(claimId, { claimLineItemIdList, params: {} });
        }
        if (!claimIssueReasonId || !claimItemIdList?.length) throw new Error("reject için claimIssueReasonId ve claimItemIdList gerekli");
        return c.rejectClaim(claimId, { claimIssueReasonId, claimItemIdList: claimItemIdList.join(","), description });
      }),
  );

  // ---------- finans ----------
  server.registerTool(
    "trendyol_finance",
    {
      title: "Trendyol finans",
      description:
        "kind=otherfinancials: transactionType PaymentOrder (hakediş ödemesi), DeductionInvoices (Trendyol'un kestiği hizmet/reklam/kargo faturaları), CreditNote, CommissionInvoice/CommissionInvocie. 15 günden uzun aralık otomatik bölünür ve açıklama bazında toplam döner. kind=cargoInvoice: kargo faturası kalemleri (invoiceSerialNumber; DeductionInvoices yanıtından). kind=compensation: Trendyol Express tazmin kayıtları. Satış/iade/indirim hareketleri için trendyol_settlements kullanın.",
      inputSchema: {
        store,
        kind: z.enum(["otherfinancials", "cargoInvoice", "compensation"]),
        transactionType: z.string().optional(),
        invoiceSerialNumber: z.string().optional(),
        startDate: z.union([z.string(), z.number()]).optional(),
        endDate: z.union([z.string(), z.number()]).optional(),
        page: z.number().int().min(0).optional(),
        size: z.number().int().optional(),
      },
      annotations: READ,
    },
    ({ store: id, kind, transactionType, invoiceSerialNumber, startDate, endDate, page, size }) =>
      run(async () => {
        const c = ty(id);
        if (kind === "cargoInvoice") {
          if (!invoiceSerialNumber) throw new Error("invoiceSerialNumber gerekli");
          return c.cargoInvoiceItems(invoiceSerialNumber, { page: page ?? 0, size: size ?? 500 });
        }
        const { start, end } = range(startDate, endDate, 14);
        if (kind === "compensation") return c.compensations({ startDate: start, endDate: end, page: page ?? 0, size: size ?? 50 });
        if (!transactionType) throw new Error("transactionType gerekli (ör. PaymentOrder, DeductionInvoices)");
        // Servis en fazla 15 günlük aralık kabul eder: uzun aralığı parçalara bölüp birleştir ve özetle.
        if (end - start <= 15 * 86_400_000) return c.otherFinancials({ transactionType, startDate: start, endDate: end, page: page ?? 0, size: size ?? 500 });
        const rows: any[] = [];
        for (let s = start; s < end; s += 15 * 86_400_000) {
          const e = Math.min(end, s + 15 * 86_400_000 - 1);
          for (let p = 0; p < 20; p++) {
            const r: any = await c.otherFinancials({ transactionType, startDate: s, endDate: e, page: p, size: 500 });
            rows.push(...(r?.content ?? []));
            if (p + 1 >= (r?.totalPages ?? 1)) break;
          }
        }
        const groups: Record<string, { count: number; debt: number; credit: number }> = {};
        for (const r of rows) {
          const k = String(r.description ?? r.transactionType ?? "?");
          const g = (groups[k] ??= { count: 0, debt: 0, credit: 0 });
          g.count++;
          g.debt += Number(r.debt) || 0;
          g.credit += Number(r.credit) || 0;
        }
        const r2 = (n: number) => Math.round(n * 100) / 100;
        return {
          period: { start: new Date(start).toISOString(), end: new Date(end).toISOString() },
          records: rows.length,
          byDescription: Object.entries(groups).map(([description, g]) => ({ description, count: g.count, debt: r2(g.debt), credit: r2(g.credit) })).sort((a, b) => b.debt + b.credit - a.debt - a.credit),
          content: rows.slice(0, 20),
          note: rows.length > 20 ? "content ilk 20 kayıttır; toplamlar hepsini kapsar." : undefined,
        };
      }),
  );

  // ---------- mağaza bilgileri ----------
  server.registerTool(
    "trendyol_seller_info",
    {
      title: "Trendyol satıcı bilgileri",
      description:
        "view=addresses: sevkiyat/iade/fatura adresleri (variant güncellemesindeki shipmentAddressId, returningAddressId burada). view=cargoProviders: kargo firmaları ve kodları. view=webhooks: kurulu webhook'lar. view=attributeValues: kategori özellik değerleri (categoryId, attributeId).",
      inputSchema: {
        store,
        view: z.enum(["addresses", "cargoProviders", "webhooks", "attributeValues"]),
        categoryId: z.number().int().optional(),
        attributeId: z.number().int().optional(),
        page: z.number().int().min(0).optional(),
        size: z.number().int().optional(),
      },
      annotations: READ,
    },
    ({ store: id, view, categoryId, attributeId, page, size }) =>
      run(async () => {
        const c = ty(id);
        if (view === "addresses") return c.addresses();
        if (view === "cargoProviders") return c.cargoProviders();
        if (view === "webhooks") return c.webhooks();
        if (!categoryId || !attributeId) throw new Error("categoryId ve attributeId gerekli");
        return c.categoryAttributeValues(categoryId, attributeId, { page: page ?? 0, size: size ?? 1000 });
      }),
  );

  server.registerTool(
    "trendyol_webhook",
    {
      title: "Trendyol webhook yönetimi",
      description:
        "Sipariş paketi olayları için webhook kurar/değiştirir. action=create body: {url, username?, password?, authenticationType: BASIC_AUTHENTICATION|API_KEY, apiKey?, subscribedStatuses?:[CREATED, PICKING, INVOICED, SHIPPED, CANCELLED, DELIVERED, UNDELIVERED, RETURNED, UNSUPPLIED, AWAITING, UNPACKED, AT_COLLECTION_POINT, VERIFIED]}. update: id + body. delete/activate/deactivate: id. Mağazada allowWrite gerekir.",
      inputSchema: {
        store,
        action: z.enum(["create", "update", "delete", "activate", "deactivate"]),
        id: z.string().optional(),
        body: z.record(z.string(), z.unknown()).optional(),
      },
      annotations: DESTRUCTIVE,
    },
    ({ store: id, action, id: wid, body }) =>
      run(async () => {
        const c = writeTy(id);
        if (action === "create") return c.webhook("POST", undefined, body);
        if (!wid) throw new Error("id gerekli");
        if (action === "update") return c.webhook("PUT", wid, body);
        if (action === "delete") return c.webhook("DELETE", wid);
        return c.webhook("PUT", wid, undefined, `/${action}`);
      }),
  );
}

export { compactPackage };
