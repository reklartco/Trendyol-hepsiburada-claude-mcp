#!/usr/bin/env node
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";
import { configPath, loadStores, publicView, type Store, type TrendyolStore, type HepsiburadaStore } from "./config.js";
import { TrendyolClient } from "./trendyol.js";
import { HepsiburadaClient, HB_SERVICES } from "./hepsiburada.js";
import { statSync } from "node:fs";
import { startSetupServer } from "./setup.js";
import { registerTrendyolExtras, compactPackage } from "./tools-trendyol.js";
import { registerHepsiburadaExtras } from "./tools-hepsiburada.js";

const VERSION = "0.2.0";
const MAX_CHARS = 90_000;

let stores: Store[] = [];
let loadError: string | null = null;
let loadedMtime = -1;
const mtimeOf = () => {
  try {
    return statSync(configPath()).mtimeMs;
  } catch {
    return 0;
  }
};
function reload() {
  loadedMtime = mtimeOf();
  try {
    stores = loadStores();
    loadError = null;
  } catch (e: any) {
    stores = [];
    loadError = String(e?.message ?? e);
  }
}
reload();

// ---------- yardımcılar ----------
function ok(data: unknown) {
  let text = typeof data === "string" ? data : JSON.stringify(data, null, 2);
  if (text.length > MAX_CHARS) text = text.slice(0, MAX_CHARS) + `\n…(yanıt ${text.length} karakter, kısaltıldı — sayfa boyutunu küçültün veya filtre ekleyin)`;
  return { content: [{ type: "text" as const, text }] };
}
function fail(e: unknown) {
  return { isError: true, content: [{ type: "text" as const, text: String((e as any)?.message ?? e) }] };
}
async function run(fn: () => Promise<unknown>) {
  try {
    return ok(await fn());
  } catch (e) {
    return fail(e);
  }
}

/** stores.json değiştiyse (ör. kurulum sayfasından) yeniden oku */
function refresh() {
  if (mtimeOf() !== loadedMtime) reload();
}

function getStore<P extends Store["platform"]>(id: string, platform: P): Extract<Store, { platform: P }> {
  refresh();
  if (loadError) throw new Error(`Yapılandırma okunamadı: ${loadError}`);
  const s = stores.find((x) => x.id === id);
  if (!s) {
    const ids = stores.filter((x) => x.platform === platform).map((x) => x.id);
    throw new Error(`"${id}" adlı mağaza yok. ${platform} mağazaları: ${ids.join(", ") || "(hiç yok)"} — list_stores ile bakabilirsiniz.`);
  }
  if (s.platform !== platform) throw new Error(`"${id}" bir ${s.platform} mağazası, ${platform} değil.`);
  return s as Extract<Store, { platform: P }>;
}
function requireWrite(s: Store) {
  if (!s.allowWrite)
    throw new Error(
      `"${s.id}" mağazası salt okunur. Yazma için kurulum sayfasında (open_setup_page) "Yazma izni" kutusunu işaretleyin ya da ${configPath()} dosyasında bu mağazaya "allowWrite": true ekleyin.`,
    );
}
const ty = (id: string) => new TrendyolClient(getStore(id, "trendyol") as TrendyolStore);
const hb = (id: string) => new HepsiburadaClient(getStore(id, "hepsiburada") as HepsiburadaStore);

/** "2026-12-01", "2026-12-01T10:00" veya epoch ms → epoch ms */
function toMs(v?: string | number): number | undefined {
  if (v === undefined || v === "") return undefined;
  if (typeof v === "number") return v;
  if (/^\d{12,}$/.test(v)) return Number(v);
  const t = Date.parse(/T|\s/.test(v) ? v : `${v}T00:00:00+03:00`);
  if (Number.isNaN(t)) throw new Error(`Tarih anlaşılamadı: ${v}`);
  return t;
}
function toYmd(v?: string): string | undefined {
  if (!v) return undefined;
  const t = toMs(v)!;
  return new Date(t + 3 * 3600_000).toISOString().slice(0, 10);
}

const storeArg = (p: string) => z.string().describe(`${p} mağaza id'si (list_stores çıktısındaki "id")`);
const dateArg = z.union([z.string(), z.number()]).optional();
const READ = { readOnlyHint: true, openWorldHint: true };
const WRITE = { readOnlyHint: false, destructiveHint: false, openWorldHint: true };

const server = new McpServer({ name: "pazaryeri-mcp", version: VERSION });

// ---------- genel ----------
server.registerTool(
  "list_stores",
  {
    title: "Mağazaları listele",
    description: "Yapılandırılmış Trendyol ve Hepsiburada mağazalarını (firma, platform, ortam, yazma izni) listeler. Sırlar gösterilmez. Diğer araçları çağırmadan önce doğru mağaza id'sini bulmak için kullanın.",
    inputSchema: { reload: z.boolean().optional().describe("true ise yapılandırma dosyası yeniden okunur") },
    annotations: READ,
  },
  async ({ reload: r }) => {
    if (r) reload();
    else refresh();
    if (loadError) return fail(`Yapılandırma okunamadı (${configPath()}): ${loadError}`);
    return ok({ configFile: configPath(), stores: stores.map(publicView) });
  },
);

let setupUrl: string | null = null;
server.registerTool(
  "open_setup_page",
  {
    title: "Mağaza kurulum sayfası",
    description:
      "Mağaza bilgilerini (satıcı ID, API anahtarları, yazma izni) kullanıcının tarayıcıdan girip kaydedeceği yerel sayfayı başlatır ve adresini döndürür. Anahtarları sohbette isteme; kullanıcıyı bu sayfaya yönlendir. Kayıttan sonra diğer araçlar yeni ayarı kendiliğinden kullanır.",
    inputSchema: {},
    annotations: { readOnlyHint: true, openWorldHint: false },
  },
  () =>
    run(async () => {
      if (!setupUrl) setupUrl = (await startSetupServer(undefined, reload)).url;
      return { url: setupUrl, configFile: configPath(), note: "Bu adresi tarayıcıda açın; sayfa yalnız bu bilgisayardan erişilebilir." };
    }),
);

// ---------- Trendyol ----------
server.registerTool(
  "trendyol_list_products",
  {
    title: "Trendyol ürünleri",
    description:
      "Trendyol mağazasındaki ürünleri Ürün V2 servisiyle listeler (content bazında; her content'in variants dizisinde barkod, stok, fiyat). Varsayılan onaylı ürünler; approved=false onaysız ürünleri getirir. page×size en fazla 10.000; daha fazlası için yanıttaki nextPageToken kullanılır.",
    inputSchema: {
      store: storeArg("Trendyol"),
      barcode: z.string().optional(),
      stockCode: z.string().optional(),
      productMainId: z.string().optional(),
      approved: z.boolean().optional().describe("Varsayılan true (onaylı). false: onaysız ürünler"),
      onSale: z.boolean().optional().describe("true: satışta, false: satışta değil"),
      archived: z.boolean().optional(),
      page: z.number().int().min(0).optional(),
      size: z.number().int().min(1).max(100).optional().describe("Varsayılan 50, en fazla 100"),
      nextPageToken: z.string().optional(),
    },
    annotations: READ,
  },
  ({ store, page, size, ...f }) => run(() => ty(store).listProducts({ ...f, page: page ?? 0, size: size ?? 50 })),
);

server.registerTool(
  "trendyol_update_price_inventory",
  {
    title: "Trendyol fiyat/stok güncelle",
    description:
      "Barkoda göre stok ve/veya fiyat günceller (tek istekte en fazla 1000 kalem). Yanıttaki batchRequestId ile trendyol_get_batch_result çağrılarak sonuç kontrol edilmelidir. Mağazada allowWrite gerekir.",
    inputSchema: {
      store: storeArg("Trendyol"),
      items: z
        .array(
          z.object({
            barcode: z.string(),
            quantity: z.number().int().min(0).optional().describe("Stok adedi"),
            salePrice: z.number().positive().optional().describe("Satış fiyatı (TL)"),
            listPrice: z.number().positive().optional().describe("Liste fiyatı (TL), salePrice'tan düşük olamaz"),
          }),
        )
        .min(1)
        .max(1000),
    },
    annotations: WRITE,
  },
  ({ store, items }) =>
    run(async () => {
      const s = getStore(store, "trendyol");
      requireWrite(s);
      return ty(store).updatePriceInventory(items);
    }),
);

server.registerTool(
  "trendyol_get_batch_result",
  {
    title: "Trendyol toplu işlem sonucu",
    description: "Fiyat/stok veya ürün işlemlerinden dönen batchRequestId'nin durumunu ve kalem bazında hataları getirir.",
    inputSchema: { store: storeArg("Trendyol"), batchRequestId: z.string() },
    annotations: READ,
  },
  ({ store, batchRequestId }) => run(() => ty(store).batchResult(batchRequestId)),
);

server.registerTool(
  "trendyol_list_orders",
  {
    title: "Trendyol siparişleri",
    description:
      "Sipariş paketlerini listeler (Order V2). Tarihler '2026-12-01' gibi verilebilir (Türkiye saati); filtre paketin SON GÜNCELLENME tarihine göredir, aralık en fazla 2 hafta, en fazla 1 ay geriye. Varsayılan detail=compact: müşteri adı/adres/telefon olmadan sipariş, tutar, indirim, kampanya ve kalem bilgisi. Kargo/fatura için müşteri bilgisi gerekirse detail=full. Satış özeti için trendyol_sales_report daha uygundur. status: Created, Picking, Invoiced, Shipped, Delivered, Cancelled, UnDelivered, Returned, AtCollectionPoint, UnPacked, UnSupplied, Awaiting.",
    inputSchema: {
      store: storeArg("Trendyol"),
      status: z.string().optional(),
      startDate: dateArg,
      endDate: dateArg,
      orderNumber: z.string().optional(),
      shipmentPackageIds: z.string().optional(),
      page: z.number().int().min(0).optional(),
      size: z.number().int().min(1).max(200).optional().describe("Varsayılan 50"),
      orderByDirection: z.enum(["ASC", "DESC"]).optional(),
      detail: z.enum(["compact", "full"]).optional(),
    },
    annotations: READ,
  },
  ({ store, startDate, endDate, page, size, detail, ...f }) =>
    run(async () => {
      const r: any = await ty(store).listOrders({
        ...f,
        orderByField: "PackageLastModifiedDate",
        startDate: toMs(startDate),
        endDate: toMs(endDate),
        page: page ?? 0,
        size: size ?? 50,
      });
      if (detail === "full") return r;
      return { totalElements: r?.totalElements, totalPages: r?.totalPages, page: r?.page, size: r?.size, content: (r?.content ?? []).map(compactPackage) };
    }),
);

server.registerTool(
  "trendyol_update_package_status",
  {
    title: "Trendyol paket durumu",
    description:
      "Sipariş paketini 'Picking' (toplanıyor) veya 'Invoiced' (faturalandı) durumuna çeker. lines: pakette güncellenecek satırlar (lineId + quantity). Invoiced için invoiceNumber verilir. Mağazada allowWrite gerekir.",
    inputSchema: {
      store: storeArg("Trendyol"),
      packageId: z.number().int().describe("shipmentPackageId (siparişlerdeki 'id')"),
      status: z.enum(["Picking", "Invoiced"]),
      lines: z.array(z.object({ lineId: z.number().int(), quantity: z.number().int().min(1) })).min(1),
      invoiceNumber: z.string().optional(),
    },
    annotations: WRITE,
  },
  ({ store, packageId, status, lines, invoiceNumber }) =>
    run(async () => {
      requireWrite(getStore(store, "trendyol"));
      return ty(store).updatePackageStatus(packageId, {
        lines,
        params: invoiceNumber ? { invoiceNumber } : {},
        status,
      });
    }),
);

server.registerTool(
  "trendyol_list_claims",
  {
    title: "Trendyol iadeleri",
    description: "İade taleplerini listeler. claimItemStatus örnekleri: Created, WaitingInAction, Accepted, Rejected, Cancelled, Unresolved.",
    inputSchema: {
      store: storeArg("Trendyol"),
      claimItemStatus: z.string().optional(),
      startDate: dateArg,
      endDate: dateArg,
      orderNumber: z.string().optional(),
      page: z.number().int().min(0).optional(),
      size: z.number().int().min(1).max(200).optional(),
    },
    annotations: READ,
  },
  ({ store, startDate, endDate, page, size, ...f }) =>
    run(() => ty(store).listClaims({ ...f, startDate: toMs(startDate), endDate: toMs(endDate), page: page ?? 0, size: size ?? 50 })),
);

server.registerTool(
  "trendyol_list_questions",
  {
    title: "Trendyol müşteri soruları",
    description: "Müşteri sorularını listeler. status: WAITING_FOR_ANSWER (cevap bekleyen), ANSWERED, REJECTED, REPORTED, WAITING_FOR_APPROVE.",
    inputSchema: {
      store: storeArg("Trendyol"),
      status: z.string().optional(),
      barcode: z.string().optional(),
      startDate: dateArg,
      endDate: dateArg,
      page: z.number().int().min(0).optional(),
      size: z.number().int().min(1).max(50).optional(),
    },
    annotations: READ,
  },
  ({ store, startDate, endDate, page, size, ...f }) =>
    run(() =>
      ty(store).listQuestions({
        ...f,
        supplierId: ty(store).sellerId,
        startDate: toMs(startDate),
        endDate: toMs(endDate),
        page: page ?? 0,
        size: size ?? 20,
      }),
    ),
);

server.registerTool(
  "trendyol_answer_question",
  {
    title: "Trendyol soru cevapla",
    description: "Bir müşteri sorusuna cevap gönderir (10-2000 karakter). Gönderilen cevap müşteriye görünür. Mağazada allowWrite gerekir.",
    inputSchema: { store: storeArg("Trendyol"), questionId: z.number().int(), text: z.string().min(10).max(2000) },
    annotations: WRITE,
  },
  ({ store, questionId, text }) =>
    run(async () => {
      requireWrite(getStore(store, "trendyol"));
      return ty(store).answerQuestion(questionId, text);
    }),
);

server.registerTool(
  "trendyol_settlements",
  {
    title: "Trendyol cari hesap ekstresi",
    description:
      "Hakediş/cari hesap hareketlerini getirir. transactionType: Sale, Return, Discount, DiscountCancel, Coupon, CouponCancel, ProvisionPositive, ProvisionNegative, ManualRefund, ManualRefundCancel, TYDiscount, TYDiscountCancel, TYCoupon, TYCouponCancel. Tarih aralığı en fazla 15 gün.",
    inputSchema: {
      store: storeArg("Trendyol"),
      transactionType: z.string(),
      startDate: z.union([z.string(), z.number()]),
      endDate: z.union([z.string(), z.number()]),
      page: z.number().int().min(0).optional(),
      size: z.number().int().refine((n) => n === 500 || n === 1000).optional().describe("500 veya 1000"),
    },
    annotations: READ,
  },
  ({ store, startDate, endDate, page, size, transactionType }) =>
    run(() => ty(store).settlements({ transactionType, startDate: toMs(startDate), endDate: toMs(endDate), page: page ?? 0, size: size ?? 500 })),
);

server.registerTool(
  "trendyol_categories",
  {
    title: "Trendyol kategoriler / özellikler / markalar",
    description: "categoryId verilirse o kategorinin özelliklerini, brandName verilirse marka aramasını, ikisi de yoksa kategori ağacını getirir (ağaç büyüktür).",
    inputSchema: { store: storeArg("Trendyol"), categoryId: z.number().int().optional(), brandName: z.string().optional() },
    annotations: READ,
  },
  ({ store, categoryId, brandName }) =>
    run(() => {
      const c = ty(store);
      if (categoryId) return c.categoryAttributes(categoryId);
      if (brandName) return c.call("GET", "/product/brands/by-name", { query: { name: brandName } });
      return c.categories();
    }),
);

server.registerTool(
  "trendyol_request",
  {
    title: "Trendyol ham API isteği",
    description:
      "Diğer araçların kapsamadığı Trendyol entegrasyon uç noktaları için. path, /integration sonrasıdır; {sellerId} otomatik doldurulur. Örn: GET /order/sellers/{sellerId}/orders. GET dışındaki istekler için mağazada allowWrite gerekir.",
    inputSchema: {
      store: storeArg("Trendyol"),
      method: z.enum(["GET", "POST", "PUT", "DELETE"]),
      path: z.string(),
      query: z.record(z.string(), z.union([z.string(), z.number(), z.boolean()])).optional(),
      body: z.unknown().optional(),
    },
    annotations: { readOnlyHint: false, destructiveHint: true, openWorldHint: true },
  },
  ({ store, method, path, query, body }) =>
    run(async () => {
      const s = getStore(store, "trendyol");
      if (method !== "GET") requireWrite(s);
      return ty(store).call(method, path, { query, body });
    }),
);

// ---------- Hepsiburada ----------
server.registerTool(
  "hepsiburada_list_listings",
  {
    title: "Hepsiburada listingleri",
    description: "Mağazanın Hepsiburada'daki listinglerini (HepsiburadaSku, MerchantSku, fiyat, stok, satılabilirlik) getirir.",
    inputSchema: {
      store: storeArg("Hepsiburada"),
      offset: z.number().int().min(0).optional(),
      limit: z.number().int().min(1).max(1000).optional().describe("Varsayılan 100"),
    },
    annotations: READ,
  },
  ({ store, offset, limit }) => run(() => hb(store).listListings({ offset: offset ?? 0, limit: limit ?? 100 })),
);

const hbSku = {
  hepsiburadaSku: z.string().optional().describe("HB SKU (merchantSku ile biri yeterli)"),
  merchantSku: z.string().optional().describe("Satıcı stok kodu"),
};
const needsSku = (i: { hepsiburadaSku?: string; merchantSku?: string }) => !!(i.hepsiburadaSku || i.merchantSku);

server.registerTool(
  "hepsiburada_update_prices",
  {
    title: "Hepsiburada fiyat güncelle",
    description:
      "Listing fiyatlarını günceller (en fazla 4000 kalem; aynı anda en fazla 5 bekleyen yükleme). Dönen id ile hepsiburada_get_upload_status (kind=price) çağrılmalıdır. Mağazada allowWrite gerekir.",
    inputSchema: {
      store: storeArg("Hepsiburada"),
      items: z.array(z.object({ ...hbSku, price: z.number().positive() }).refine(needsSku, "hepsiburadaSku veya merchantSku gerekli")).min(1).max(4000),
    },
    annotations: WRITE,
  },
  ({ store, items }) =>
    run(async () => {
      requireWrite(getStore(store, "hepsiburada"));
      return hb(store).priceUpload(items);
    }),
);

server.registerTool(
  "hepsiburada_update_stocks",
  {
    title: "Hepsiburada stok güncelle",
    description:
      "Listing stoklarını günceller (en fazla 4000 kalem). Stok 0 ürünü satışa kapatır. Dönen id ile hepsiburada_get_upload_status (kind=stock) çağrılmalıdır. Mağazada allowWrite gerekir.",
    inputSchema: {
      store: storeArg("Hepsiburada"),
      items: z
        .array(z.object({ ...hbSku, availableStock: z.number().int().min(0) }).refine(needsSku, "hepsiburadaSku veya merchantSku gerekli"))
        .min(1)
        .max(4000),
    },
    annotations: WRITE,
  },
  ({ store, items }) =>
    run(async () => {
      requireWrite(getStore(store, "hepsiburada"));
      return hb(store).stockUpload(items);
    }),
);

server.registerTool(
  "hepsiburada_get_upload_status",
  {
    title: "Hepsiburada yükleme sonucu",
    description: "Fiyat, stok veya envanter yüklemesinin sonucunu (başarılı/hatalı SKU'lar) getirir.",
    inputSchema: { store: storeArg("Hepsiburada"), kind: z.enum(["price", "stock", "inventory"]), id: z.string() },
    annotations: READ,
  },
  ({ store, kind, id }) => run(() => hb(store).uploadStatus(kind, id)),
);

server.registerTool(
  "hepsiburada_list_orders",
  {
    title: "Hepsiburada siparişleri",
    description: "Ödemesi tamamlanmış, paketlenmeyi bekleyen sipariş kalemlerini listeler. Tarihler '2026-12-01' biçiminde verilebilir.",
    inputSchema: {
      store: storeArg("Hepsiburada"),
      offset: z.number().int().min(0).optional(),
      limit: z.number().int().min(1).max(100).optional().describe("Varsayılan 50"),
      beginDate: z.string().optional(),
      endDate: z.string().optional(),
    },
    annotations: READ,
  },
  ({ store, offset, limit, beginDate, endDate }) =>
    run(() => hb(store).listOrders({ offset: offset ?? 0, limit: limit ?? 50, begindate: toYmd(beginDate), enddate: toYmd(endDate) })),
);

server.registerTool(
  "hepsiburada_get_order",
  {
    title: "Hepsiburada sipariş detayı",
    description: "Sipariş numarasına göre siparişin tüm kalemlerini ve durumlarını getirir.",
    inputSchema: { store: storeArg("Hepsiburada"), orderNumber: z.string() },
    annotations: READ,
  },
  ({ store, orderNumber }) => run(() => hb(store).getOrder(orderNumber)),
);

server.registerTool(
  "hepsiburada_list_packages",
  {
    title: "Hepsiburada paketleri",
    description: "Oluşturulmuş (kargoya hazır) paketleri, kargo barkodu ve kalemleriyle listeler. Tarih aralığı verilebilir.",
    inputSchema: {
      store: storeArg("Hepsiburada"),
      offset: z.number().int().min(0).optional(),
      limit: z.number().int().min(1).max(100).optional(),
      beginDate: z.string().optional(),
      endDate: z.string().optional(),
    },
    annotations: READ,
  },
  ({ store, offset, limit, beginDate, endDate }) =>
    run(() => hb(store).listPackages({ offset: offset ?? 0, limit: limit ?? 50, begindate: toYmd(beginDate), enddate: toYmd(endDate) })),
);

server.registerTool(
  "hepsiburada_request",
  {
    title: "Hepsiburada ham API isteği",
    description:
      "Diğer araçların kapsamadığı Hepsiburada uç noktaları için (paketleme, kargo, iptal, fatura, iade, soru-cevap, katalog). service: listing (listing-external), oms (oms-external), mpop (katalog), asktoseller (Satıcıya Sor). path içindeki {merchantId} otomatik doldurulur. Örn: service=oms, GET /packages/merchantid/{merchantId}. GET dışındaki istekler için mağazada allowWrite gerekir.",
    inputSchema: {
      store: storeArg("Hepsiburada"),
      service: z.enum(HB_SERVICES),
      method: z.enum(["GET", "POST", "PUT", "DELETE"]),
      path: z.string(),
      query: z.record(z.string(), z.union([z.string(), z.number(), z.boolean()])).optional(),
      body: z.unknown().optional(),
    },
    annotations: { readOnlyHint: false, destructiveHint: true, openWorldHint: true },
  },
  ({ store, service, method, path, query, body }) =>
    run(async () => {
      const s = getStore(store, "hepsiburada");
      if (method !== "GET") requireWrite(s);
      return hb(store).call(service, method, path, { query, body });
    }),
);

// ---------- ek araçlar ----------
const extraCtx = { run, getStore: getStore as any, requireWrite, ty, hb, toMs, toYmd, storeArg, READ, WRITE };
registerTrendyolExtras(server, extraCtx);
registerHepsiburadaExtras(server, extraCtx);

// ---------- başlat ----------
const transport = new StdioServerTransport();
await server.connect(transport);
console.error(
  `pazaryeri-mcp ${VERSION} hazır — ${loadError ? "YAPILANDIRMA HATASI: " + loadError : stores.length + " mağaza"} (${configPath()})`,
);
