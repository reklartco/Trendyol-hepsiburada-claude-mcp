/** Hepsiburada için ek araçlar: komisyon, buybox, muhasebe/satış özeti, iadeler, sorular, katalog, satıcı kampanyaları. */
import { z } from "zod";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { HepsiburadaClient } from "./hepsiburada.js";
import type { Store } from "./config.js";

type Ctx = {
  run: (fn: () => Promise<unknown>) => Promise<any>;
  getStore: (id: string, platform: Store["platform"]) => Store;
  requireWrite: (s: Store) => void;
  hb: (id: string) => HepsiburadaClient;
  toMs: (v?: string | number) => number | undefined;
  toYmd: (v?: string) => string | undefined;
  storeArg: (p: string) => z.ZodString;
  READ: Record<string, boolean>;
  WRITE: Record<string, boolean>;
};

const DESTRUCTIVE = { readOnlyHint: false, destructiveHint: true, openWorldHint: true };
const r2 = (n: number) => Math.round(n * 100) / 100;

/** "2026-12-01" → "2026-12-01 00:00" (Hepsiburada talep servisi biçimi) */
const hbDateTime = (v: string | undefined, end = false) => (v ? (/\d{2}:\d{2}/.test(v) ? v : `${v} ${end ? "23:59" : "00:00"}`) : undefined);

/** Muhasebe kayıtlarını işlem türüne ve SKU'ya göre özetler. Alan adları belgede yazmadığı için esnek okunur. */
function summarizeTransactions(rows: any[]) {
  const pick = (o: any, keys: string[]) => keys.find((k) => o && o[k] !== undefined && o[k] !== null);
  const sample = rows[0] ?? {};
  const typeKey = pick(sample, ["transactionType", "TransactionType", "type", "Type"]);
  const amountKey = pick(sample, ["amount", "Amount", "totalAmount", "TotalAmount", "netAmount", "NetAmount"]);
  const skuKey = pick(sample, ["sku", "Sku", "merchantSku", "MerchantSku", "hbSku", "HbSku"]);
  // Tutar alanı { value, currencyCode } nesnesi ya da düz sayı olabilir.
  const num = (v: any) => Number(v && typeof v === "object" ? v.value : v) || 0;
  const byType: Record<string, { count: number; total: number; net: number; qty: number }> = {};
  const bySku: Record<string, { product?: string; qty: number; t: Record<string, number> }> = {};
  for (const r of rows) {
    const t = String(typeKey ? r[typeKey] : "?");
    const a = num(amountKey ? r[amountKey] : 0);
    const n = r.netAmount !== undefined ? num(r.netAmount) : a;
    const q = Number(r.quantity) || 0;
    byType[t] ??= { count: 0, total: 0, net: 0, qty: 0 };
    byType[t].count++;
    byType[t].total += a;
    byType[t].net += n;
    byType[t].qty += q;
    if (skuKey && r[skuKey]) {
      const s = (bySku[r[skuKey]] ??= { qty: 0, t: {} });
      s.product ??= r.productName ?? undefined;
      if (t === "Payment") s.qty += q;
      s.t[t] = (s.t[t] ?? 0) + a;
    }
  }
  const types = Object.entries(byType)
    .map(([type, v]) => ({ type, count: v.count, quantity: v.qty, total: r2(v.total), netExVat: r2(v.net) }))
    .sort((a, b) => Math.abs(b.total) - Math.abs(a.total));
  const skus = Object.entries(bySku)
    .map(([sku, s]) => {
      const total = Object.values(s.t).reduce((x, y) => x + y, 0);
      return { sku, product: s.product, soldQty: s.qty, sales: r2(s.t.Payment ?? 0), netAfterDeductions: r2(total), ...Object.fromEntries(Object.entries(s.t).filter(([k]) => k !== "Payment").map(([k, v]) => [k, r2(v)])) };
    })
    .sort((a, b) => b.sales - a.sales)
    .slice(0, 40);
  const grand = Object.values(byType).reduce((x, v) => x + v.total, 0);
  return { fieldsUsed: { typeKey, amountKey, skuKey }, netTotal: r2(grand), byType: types, bySku: skus };
}

export function registerHepsiburadaExtras(server: McpServer, x: Ctx) {
  const { run, getStore, requireWrite, hb, toYmd, storeArg, READ, WRITE } = x;
  const store = storeArg("Hepsiburada");
  const writeHb = (id: string) => {
    requireWrite(getStore(id, "hepsiburada"));
    return hb(id);
  };

  // ---------- analiz / finans ----------
  server.registerTool(
    "hepsiburada_accounting",
    {
      title: "Hepsiburada muhasebe kayıtları",
      description:
        "Kayıt bazlı muhasebe: ödemeler, komisyon, kampanya indirimi (CampaignDiscount), reklam (AdSharingExpense, MarketingExpense), kargo payı, iade, stopaj vb. transactionTypes virgüllü (boş = hepsi). Tarih: orderDate aralığı önerilir. summarize=true ise sayfaları toplayıp işlem türü ve SKU bazında toplamlar döner.",
      inputSchema: {
        store,
        transactionTypes: z.string().optional().describe("örn. Commission,CampaignDiscount,AdSharingExpense,Payment"),
        status: z.string().optional().describe("Paid, WillBePaid"),
        orderNumber: z.string().optional(),
        sku: z.string().optional(),
        orderDateStart: z.string().optional(),
        orderDateEnd: z.string().optional(),
        paymentDateStart: z.string().optional(),
        paymentDateEnd: z.string().optional(),
        offset: z.number().int().min(0).optional(),
        limit: z.number().int().min(1).max(100).optional(),
        summarize: z.boolean().optional(),
      },
      annotations: READ,
    },
    ({ store: id, transactionTypes, status, orderNumber, sku, orderDateStart, orderDateEnd, paymentDateStart, paymentDateEnd, offset, limit, summarize }) =>
      run(async () => {
        const c = hb(id);
        const base: any = {
          TransactionTypes: transactionTypes,
          Status: status,
          OrderNumber: orderNumber,
          Sku: sku,
          OrderDateStart: toYmd(orderDateStart),
          OrderDateEnd: toYmd(orderDateEnd),
          PaymentDateStart: toYmd(paymentDateStart),
          PaymentDateEnd: toYmd(paymentDateEnd),
        };
        if (!summarize) return c.transactions({ ...base, Offset: offset ?? 0, Limit: limit ?? 100 });
        const rows: any[] = [];
        for (let off = 0; off < 20_000; off += 100) {
          const r: any = await c.transactions({ ...base, Offset: off, Limit: 100 });
          const list = Array.isArray(r) ? r : r?.data ?? r?.items ?? r?.transactions ?? r?.Data ?? [];
          rows.push(...list);
          if (list.length < 100) break;
        }
        return { records: rows.length, ...summarizeTransactions(rows) };
      }),
  );

  server.registerTool(
    "hepsiburada_sales_report",
    {
      title: "Hepsiburada satış ve kampanya özeti",
      description:
        "Sipariş tarihi aralığındaki muhasebe kayıtlarını işlem türüne göre toplar: satış faturaları, komisyon, kampanya indirimi, reklam ve kargo kesintileri, iadeler; SKU bazında kırılım. Öneri hazırlamak için kullanın. Kişisel veri döndürmez.",
      inputSchema: {
        store,
        startDate: z.string().optional().describe("Varsayılan 7 gün önce"),
        endDate: z.string().optional().describe("Varsayılan bugün"),
      },
      annotations: READ,
    },
    ({ store: id, startDate, endDate }) =>
      run(async () => {
        const c = hb(id);
        const end = endDate ?? new Date(Date.now() + 3 * 3600_000).toISOString().slice(0, 10);
        const start = startDate ?? new Date(Date.now() + 3 * 3600_000 - 7 * 86_400_000).toISOString().slice(0, 10);
        const rows: any[] = [];
        for (let off = 0; off < 20_000; off += 100) {
          const r: any = await c.transactions({ OrderDateStart: toYmd(start), OrderDateEnd: toYmd(end), Offset: off, Limit: 100 });
          const list = Array.isArray(r) ? r : r?.data ?? r?.items ?? r?.transactions ?? r?.Data ?? [];
          rows.push(...list);
          if (list.length < 100) break;
        }
        return {
          period: { from: start, to: end },
          records: rows.length,
          ...summarizeTransactions(rows),
          notes: [
            "Tutarlar Hepsiburada muhasebe kayıtlarındandır; satış kayıtları teslimattan/faturalamadan sonra oluşur, son günler eksik görünebilir.",
            "CampaignDiscount: kampanya indirimi; AdSharingExpense/MarketingExpense: reklam kesintileri; Commission: komisyon.",
          ],
        };
      }),
  );

  server.registerTool(
    "hepsiburada_commissions",
    {
      title: "Hepsiburada komisyon oranları",
      description: "SKU'ların komisyon bilgisini getirir (istek başına en fazla 50 SKU; daha fazlası otomatik bölünür).",
      inputSchema: { store, skuList: z.array(z.string()).min(1).max(500) },
      annotations: READ,
    },
    ({ store: id, skuList }) =>
      run(async () => {
        const c = hb(id);
        const out: unknown[] = [];
        for (let i = 0; i < skuList.length; i += 50) out.push(await c.commissions(skuList.slice(i, i + 50)));
        return out.length === 1 ? out[0] : out;
      }),
  );

  server.registerTool(
    "hepsiburada_buybox",
    {
      title: "Hepsiburada buybox sırası",
      description:
        "SKU'ların buybox sıralamasını getirir: her satıcı için sıra, satıcı adı, fiyat, kargoya veriliş süresi, satıcı puanı. Yalnız satışta olan (IsSalable) SKU'lar; istek başına 10 SKU, fazlası otomatik bölünür.",
      inputSchema: { store, skuList: z.array(z.string()).min(1).max(200) },
      annotations: READ,
    },
    ({ store: id, skuList }) =>
      run(async () => {
        const c = hb(id);
        const variants: unknown[] = [];
        for (let i = 0; i < skuList.length; i += 10) {
          const r: any = await c.buybox(skuList.slice(i, i + 10));
          variants.push(...(r?.variants ?? (Array.isArray(r) ? r : [r])));
        }
        return { variants };
      }),
  );

  // ---------- sipariş / paket durumları ----------
  server.registerTool(
    "hepsiburada_orders_by_status",
    {
      title: "Hepsiburada sipariş/paket durumları",
      description:
        "status=cancelled (iptal edilen siparişler), paymentawaiting (ödeme bekleyen), shipped (kargoda), delivered (teslim edilen; hasInvoice içerir), undelivered (teslim edilemeyen), unpacked (bölünmüş), missing-invoice (faturası eksik paketler). Tarih '2026-12-01' ya da '2026-12-01 10:00'; limit en fazla 50.",
      inputSchema: {
        store,
        status: z.enum(["cancelled", "paymentawaiting", "shipped", "delivered", "undelivered", "unpacked", "missing-invoice"]),
        beginDate: z.string().optional(),
        endDate: z.string().optional(),
        offset: z.number().int().min(0).optional(),
        limit: z.number().int().min(1).max(50).optional(),
      },
      annotations: READ,
    },
    ({ store: id, status, beginDate, endDate, offset, limit }) =>
      run(() => hb(id).listByStatus(status, { begindate: hbDateTime(beginDate), enddate: hbDateTime(endDate, true), offset: offset ?? 0, limit: limit ?? 50 })),
  );

  // ---------- iadeler ----------
  server.registerTool(
    "hepsiburada_claims",
    {
      title: "Hepsiburada talepler / iadeler",
      description: "İade ve değişim taleplerini listeler. status verilirse yalnız o durumdakiler (örn. awaitingpreapproval). Tarihler '2026-12-01' ya da '2026-12-01 10:00'.",
      inputSchema: {
        store,
        status: z.string().optional(),
        beginDate: z.string().optional(),
        endDate: z.string().optional(),
        offset: z.number().int().min(0).optional(),
        limit: z.number().int().min(1).max(100).optional(),
      },
      annotations: READ,
    },
    ({ store: id, status, beginDate, endDate, offset, limit }) =>
      run(() => hb(id).listClaims(status, { beginDate: hbDateTime(beginDate), endDate: hbDateTime(endDate, true), offset: offset ?? 0, limit: limit ?? 50 })),
  );

  server.registerTool(
    "hepsiburada_claim_action",
    {
      title: "Hepsiburada talep onay / ret",
      description:
        "action=accept body: {FinalizedWith?: 'Refund'|'Change', InvoiceLink?, AcceptionReason?}. action=reject body: {ClaimRejectionReason, MerchantStatement, Reports?, UploadedReportsUrls?}. action=preapprovalconfirm body: {preApprovalReason: 'ProductInvestigation'}. Müşteriye yansır; kullanıcı onayı alın. Mağazada allowWrite gerekir.",
      inputSchema: {
        store,
        claimNumber: z.string(),
        action: z.enum(["accept", "reject", "preapprovalconfirm"]),
        body: z.record(z.string(), z.unknown()).optional(),
      },
      annotations: DESTRUCTIVE,
    },
    ({ store: id, claimNumber, action, body }) => run(async () => writeHb(id).claimAction(claimNumber, action, body ?? {})),
  );

  // ---------- sorular ----------
  server.registerTool(
    "hepsiburada_questions",
    {
      title: "Hepsiburada müşteri soruları",
      description:
        "Satıcıya Sor soruları. view=list (status: WaitingForAnswer, Answered, Rejected, AutoClosed; source 1=siparişsiz, 2=siparişle ilgili; cevap süresi 1 iş günü — expireDate), view=detail (number), view=count.",
      inputSchema: {
        store,
        view: z.enum(["list", "detail", "count"]).optional(),
        number: z.string().optional(),
        status: z.string().optional(),
        source: z.number().int().optional(),
        search: z.string().optional(),
        page: z.number().int().min(1).optional(),
        size: z.number().int().min(1).max(100).optional(),
      },
      annotations: READ,
    },
    ({ store: id, view, number, status, source, search, page, size }) =>
      run(async () => {
        const c = hb(id);
        if (view === "detail") {
          if (!number) throw new Error("number gerekli");
          return c.getQuestion(number);
        }
        if (view === "count") return c.questionCount({ status, source });
        return c.listQuestions({ status, source, search, page: page ?? 1, size: size ?? 25 });
      }),
  );

  server.registerTool(
    "hepsiburada_answer_question",
    {
      title: "Hepsiburada soru cevapla",
      description: "Satıcıya Sor sorusuna cevap gönderir (en fazla 2000 karakter). Müşteriye görünür. Mağazada allowWrite gerekir.",
      inputSchema: { store, number: z.string(), answer: z.string().min(2).max(2000) },
      annotations: WRITE,
    },
    ({ store: id, number, answer }) => run(async () => writeHb(id).answerQuestion(number, answer)),
  );

  // ---------- listing / katalog ----------
  server.registerTool(
    "hepsiburada_listing_state",
    {
      title: "Hepsiburada listing aç / kapat",
      description: "SKU'yu satışa açar (activate; fiyat ve stok sıfırdan büyük olmalı) ya da satıştan kaldırır (deactivate). Mağazada allowWrite gerekir.",
      inputSchema: { store, action: z.enum(["activate", "deactivate"]), skus: z.array(z.string()).min(1).max(100) },
      annotations: WRITE,
    },
    ({ store: id, action, skus }) =>
      run(async () => {
        const c = writeHb(id);
        const results: Record<string, unknown> = {};
        for (const sku of skus) {
          try {
            results[sku] = (await c.setListingActive(sku, action === "activate")) ?? "ok";
          } catch (e: any) {
            results[sku] = `HATA: ${e?.message ?? e}`;
          }
        }
        return results;
      }),
  );

  server.registerTool(
    "hepsiburada_catalog",
    {
      title: "Hepsiburada katalog ürünleri",
      description: "view=products: satıcının katalog ürünleri (barcode, merchantSku, hbSku filtreleri). view=status: merchantSku listesinin katalog onay durumu.",
      inputSchema: {
        store,
        view: z.enum(["products", "status"]),
        barcode: z.string().optional(),
        merchantSku: z.string().optional(),
        hbSku: z.string().optional(),
        merchantSkuList: z.array(z.string()).max(500).optional(),
        page: z.number().int().min(0).optional(),
        size: z.number().int().min(1).max(1000).optional(),
      },
      annotations: READ,
    },
    ({ store: id, view, merchantSkuList, page, size, ...q }) =>
      run(async () => {
        const c = hb(id);
        if (view === "status") {
          if (!merchantSkuList?.length) throw new Error("merchantSkuList gerekli");
          return c.catalogStatus(merchantSkuList);
        }
        return c.catalogProducts({ ...q, page: page ?? 0, size: size ?? 100 });
      }),
  );

  // ---------- satıcı kampanyaları ----------
  server.registerTool(
    "hepsiburada_campaigns",
    {
      title: "Hepsiburada satıcı kampanyaları",
      description:
        "Satıcının kendi sepet indirimi kampanyaları: view=discounts (liste), discount (campaignId ayrıntısı), budgets (bütçeler), limits (kurallar/limitler), categories (kampanya açılabilecek kategoriler). Hepsiburada'nın düzenlediği kampanyalara katılım API'de yoktur.",
      inputSchema: {
        store,
        view: z.enum(["discounts", "discount", "budgets", "limits", "categories"]),
        campaignId: z.string().optional(),
        page: z.number().int().min(0).optional(),
        pageSize: z.number().int().min(1).max(100).optional(),
      },
      annotations: READ,
    },
    ({ store: id, view, campaignId, page, pageSize }) =>
      run(async () => {
        if (view === "discount" && !campaignId) throw new Error("campaignId gerekli");
        return hb(id).selfCampaign(view, view === "discounts" ? { page: page ?? 1, pagesize: pageSize ?? 20 } : { campaignId });
      }),
  );

  server.registerTool(
    "hepsiburada_campaign_action",
    {
      title: "Hepsiburada satıcı kampanyası oluştur / iptal",
      description:
        "kind=percent-discount (yüzde indirim), tl-discount (TL indirim), xy-discount (X al Y öde) kampanyası oluşturur; cancel-discount iptal eder. body Hepsiburada belgesindeki biçimdedir (tarih aralığı, SKU/kategori, oran/tutar, bütçe). İndirim satıcının cebinden çıkar: tutarı ve süreyi yazıp kullanıcıdan açık onay alın. Önce hepsiburada_campaigns view=limits ve budgets okuyun. Mağazada allowWrite gerekir.",
      inputSchema: {
        store,
        kind: z.enum(["percent-discount", "tl-discount", "xy-discount", "cancel-discount"]),
        body: z.record(z.string(), z.unknown()),
      },
      annotations: DESTRUCTIVE,
    },
    ({ store: id, kind, body }) => run(async () => writeHb(id).selfCampaignWrite(kind, body)),
  );
}
