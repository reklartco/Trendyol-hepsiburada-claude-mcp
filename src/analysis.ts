/**
 * Sunucu tarafında özetleme: büyük sipariş listelerini Claude'a ham göndermek yerine
 * kişisel veri içermeyen, karar vermeye yarayan özetler üretir.
 */
import type { TrendyolClient } from "./trendyol.js";

const DAY = 86_400_000;
const TR_OFFSET = 3 * 3600_000;
export const trDay = (ms: number) => new Date(ms + TR_OFFSET).toISOString().slice(0, 10);
/** Trendyol orderDate alanı zaten GMT+3 kaydırılmış epoch olarak gelir (belgede belirtilir). */
const orderDay = (ms: number) => new Date(ms).toISOString().slice(0, 10);
const orderUtc = (ms: number) => ms - TR_OFFSET;
const r2 = (n: number) => Math.round(n * 100) / 100;
const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : Number(v) || 0);

// ---------- sipariş sadeleştirme ----------
/** Müşteri adı, adres, telefon, e-posta, TCKN içermeyen paket özeti */
export function compactPackage(p: any) {
  return {
    packageId: p.shipmentPackageId ?? p.id,
    orderNumber: p.orderNumber,
    status: p.status ?? p.shipmentPackageStatus,
    orderDate: p.orderDate ? new Date(p.orderDate).toISOString().slice(0, 16).replace("T", " ") : null,
    city: p.shipmentAddress?.city ?? null,
    cargo: p.cargoProviderName,
    cargoTrackingNumber: p.cargoTrackingNumber,
    agreedDeliveryDate: p.agreedDeliveryDate ? trDay(p.agreedDeliveryDate) : null,
    fastDelivery: !!p.fastDelivery,
    commercial: !!p.commercial,
    micro: !!p.micro,
    gross: p.packageGrossAmount ?? p.grossAmount,
    sellerDiscount: p.packageSellerDiscount,
    trendyolDiscount: p.packageTyDiscount,
    totalPrice: p.packageTotalPrice ?? p.totalPrice,
    discounts: (p.discountDisplays ?? []).map((d: any) => `${d.displayName}: ${d.discountAmount}`),
    invoiceStatus: p.invoiceStatus,
    lines: (p.lines ?? []).map((l: any) => ({
      lineId: l.lineId ?? l.id,
      barcode: l.barcode,
      stockCode: l.stockCode ?? l.merchantSku,
      product: l.productName,
      quantity: l.quantity,
      unitPrice: l.lineUnitPrice ?? l.price,
      gross: l.lineGrossAmount ?? l.price,
      sellerDiscount: l.lineSellerDiscount,
      trendyolDiscount: l.lineTyDiscount,
      commissionRate: l.commission,
      salesCampaignId: l.salesCampaignId,
      status: l.orderLineItemStatusName,
      cancelReason: l.cancelReason || undefined,
    })),
  };
}

// ---------- sipariş toplama ----------
/**
 * Trendyol tarih filtresi paketin son güncellenme tarihine göre çalışır ve en fazla 14 günlük
 * pencere kabul eder; erişim en fazla ~1 ay geriye. Burada aralık 14 günlük parçalara bölünür,
 * tüm sayfalar çekilir ve sonuç sipariş tarihine (orderDate) göre süzülür.
 */
export async function fetchTrendyolPackages(c: TrendyolClient, from: number, to: number, status?: string) {
  const now = Date.now();
  const queryEnd = Math.min(now, Math.max(to, now)); // sonradan güncellenen paketleri de yakala
  const earliest = now - 31 * DAY;
  const queryStart = Math.max(from, earliest);
  const seen = new Map<number, any>();
  for (let s = queryStart; s < queryEnd; s += 14 * DAY) {
    const e = Math.min(s + 14 * DAY - 1, queryEnd);
    for (let page = 0, pages = 1; page < pages && page < 50; page++) {
      const r: any = await c.listOrders({ startDate: s, endDate: e, page, size: 200, status, orderByField: "PackageLastModifiedDate", orderByDirection: "DESC" });
      pages = r?.totalPages ?? 0;
      for (const p of r?.content ?? []) seen.set(p.shipmentPackageId ?? p.id, p);
    }
  }
  const list = [...seen.values()].filter((p) => orderUtc(p.orderDate) >= from && orderUtc(p.orderDate) <= to);
  return { packages: list, truncatedBefore: from < earliest ? trDay(earliest) : null };
}

const CANCEL = new Set(["Cancelled", "UnSupplied"]);
const RETURN = new Set(["Returned", "UnDelivered"]);

export function salesReport(packages: any[], opts: { groupBy?: "day" | "product" | "campaign"; top?: number } = {}) {
  const top = opts.top ?? 15;
  const status: Record<string, number> = {};
  const days: Record<string, { packages: number; cancelled: number; units: number; revenue: number }> = {};
  const products = new Map<string, { barcode: string; product: string; units: number; revenue: number; gross: number; sellerDiscount: number; tyDiscount: number; commission: number; cancelledUnits: number }>();
  const campaigns = new Map<string, { label: string; packages: number; units: number; revenue: number; sellerDiscount: number; tyDiscount: number }>();
  const cities: Record<string, number> = {};
  let revenue = 0, gross = 0, sellerDisc = 0, tyDisc = 0, units = 0, commission = 0, cancelledPk = 0, returnedPk = 0, valid = 0, fast = 0;

  for (const p of packages) {
    const st = p.status ?? p.shipmentPackageStatus;
    status[st] = (status[st] ?? 0) + 1;
    const d = orderDay(p.orderDate);
    days[d] ??= { packages: 0, cancelled: 0, units: 0, revenue: 0 };
    days[d].packages++;
    if (CANCEL.has(st)) {
      cancelledPk++;
      days[d].cancelled++;
      for (const l of p.lines ?? []) {
        const k = l.barcode ?? l.productName;
        const e = products.get(k);
        if (e) e.cancelledUnits += num(l.quantity);
        else products.set(k, { barcode: l.barcode, product: l.productName, units: 0, revenue: 0, gross: 0, sellerDiscount: 0, tyDiscount: 0, commission: 0, cancelledUnits: num(l.quantity) });
      }
      continue;
    }
    if (RETURN.has(st)) returnedPk++;
    valid++;
    if (p.fastDelivery) fast++;
    const city = p.shipmentAddress?.city;
    if (city) cities[city] = (cities[city] ?? 0) + 1;
    const pkTotal = num(p.packageTotalPrice ?? p.totalPrice);
    revenue += pkTotal;
    days[d].revenue += pkTotal;

    const labels = (p.discountDisplays ?? []).map((x: any) => x.displayName).filter(Boolean);
    for (const l of p.lines ?? []) {
      const q = num(l.quantity);
      const lg = num(l.lineGrossAmount ?? l.price) * q;
      const ls = num(l.lineSellerDiscount) * q;
      const lt = num(l.lineTyDiscount) * q;
      const lr = l.lineUnitPrice != null ? num(l.lineUnitPrice) * q : num(l.amount ?? l.price * q);
      const lc = (lr * num(l.commission)) / 100;
      units += q; gross += lg; sellerDisc += ls; tyDisc += lt; commission += lc;
      days[d].units += q;
      const k = l.barcode ?? l.productName;
      const e = products.get(k) ?? { barcode: l.barcode, product: l.productName, units: 0, revenue: 0, gross: 0, sellerDiscount: 0, tyDiscount: 0, commission: 0, cancelledUnits: 0 };
      e.units += q; e.revenue += lr; e.gross += lg; e.sellerDiscount += ls; e.tyDiscount += lt; e.commission += lc;
      products.set(k, e);

      const ck = l.salesCampaignId != null ? String(l.salesCampaignId) : "yok";
      const c = campaigns.get(ck) ?? { label: "", packages: 0, units: 0, revenue: 0, sellerDiscount: 0, tyDiscount: 0 };
      c.units += q; c.revenue += lr; c.sellerDiscount += ls; c.tyDiscount += lt;
      if (!c.label && labels.length) c.label = labels.join(" + ");
      campaigns.set(ck, c);
    }
    const seenC = new Set((p.lines ?? []).map((l: any) => (l.salesCampaignId != null ? String(l.salesCampaignId) : "yok")));
    for (const ck of seenC) campaigns.get(ck as string)!.packages++;
  }

  const prodList = [...products.values()]
    .sort((a, b) => b.revenue - a.revenue)
    .map((p) => ({
      barcode: p.barcode,
      product: p.product,
      units: p.units,
      revenue: r2(p.revenue),
      avgPrice: p.units ? r2(p.revenue / p.units) : null,
      sellerDiscountPct: p.gross ? r2((p.sellerDiscount / p.gross) * 100) : 0,
      trendyolDiscountPct: p.gross ? r2((p.tyDiscount / p.gross) * 100) : 0,
      estCommission: r2(p.commission),
      cancelledUnits: p.cancelledUnits,
    }));
  const campList = [...campaigns.entries()]
    .sort((a, b) => b[1].revenue - a[1].revenue)
    .map(([id, c]) => ({
      salesCampaignId: id,
      label: c.label || null,
      packages: c.packages,
      units: c.units,
      revenue: r2(c.revenue),
      revenueSharePct: revenue ? r2((c.revenue / revenue) * 100) : 0,
      sellerDiscount: r2(c.sellerDiscount),
      trendyolDiscount: r2(c.tyDiscount),
    }));

  return {
    totals: {
      packages: packages.length,
      validPackages: valid,
      cancelledPackages: cancelledPk,
      cancelRatePct: packages.length ? r2((cancelledPk / packages.length) * 100) : 0,
      returnedOrUndelivered: returnedPk,
      units,
      revenue: r2(revenue),
      grossBeforeDiscount: r2(gross),
      sellerFundedDiscount: r2(sellerDisc),
      trendyolFundedDiscount: r2(tyDisc),
      estCommission: r2(commission),
      estNetAfterCommission: r2(revenue - commission),
      avgBasket: valid ? r2(revenue / valid) : 0,
      fastDeliveryPackages: fast,
    },
    statusCounts: status,
    byDay: Object.fromEntries(Object.entries(days).sort().map(([k, v]) => [k, { ...v, revenue: r2(v.revenue) }])),
    topProducts: prodList.slice(0, top),
    productCount: prodList.length,
    campaigns: campList.slice(0, top),
    topCities: Object.entries(cities).sort((a, b) => b[1] - a[1]).slice(0, 10),
    notes: [
      "revenue: iptaller hariç paket toplam tutarı (müşterinin ödediği, KDV dahil).",
      "estCommission: sipariş satırındaki komisyon oranından tahmin; kesin rakam cari ekstrededir.",
      "salesCampaignId 'yok' = kampanyasız satış. sellerFundedDiscount satıcının, trendyolFundedDiscount Trendyol'un karşıladığı indirim.",
    ],
  };
}

// ---------- buybox ----------
export async function buyboxReport(c: TrendyolClient, barcodes: string[]) {
  const uniq = [...new Set(barcodes.filter(Boolean))].slice(0, 200);
  const info = new Map<string, any>();
  for (let i = 0; i < uniq.length; i += 10) {
    const r: any = await c.buybox(uniq.slice(i, i + 10));
    for (const b of r?.buyboxInfo ?? []) info.set(b.barcode, b);
  }
  // kendi fiyat ve stokları
  const own = new Map<string, any>();
  for (let i = 0; i < uniq.length; i += 50) {
    const r: any = await c.listInventoryAndPrice({ barcodes: uniq.slice(i, i + 50).join(","), size: 100 });
    for (const content of r?.content ?? []) for (const v of content.variants ?? [content]) if (v.barcode) own.set(v.barcode, { ...v, title: content.title });
  }
  const rows = uniq.map((bc) => {
    const b = info.get(bc) ?? {};
    const o = own.get(bc) ?? {};
    const myPrice = o.price?.salePrice ?? o.salePrice ?? null;
    const seen = o.price?.priceSeenByCustomer ?? null;
    const bbp = b.buyboxPrice ?? null;
    return {
      barcode: bc,
      title: o.title ?? null,
      buyboxOrder: b.buyboxOrder ?? null,
      hasMultipleSeller: b.hasMultipleSeller ?? null,
      buyboxPrice: bbp,
      mySalePrice: myPrice,
      priceSeenByCustomer: seen,
      gapToBuybox: bbp != null && myPrice != null ? r2(myPrice - bbp) : null,
      gapPct: bbp && myPrice != null ? r2(((myPrice - bbp) / bbp) * 100) : null,
      stock: o.stock?.quantity ?? o.quantity ?? null,
    };
  });
  const losing = rows.filter((r) => r.buyboxOrder != null && r.buyboxOrder > 1);
  return {
    checked: rows.length,
    winning: rows.filter((r) => r.buyboxOrder === 1).length,
    losing: losing.length,
    noCompetition: rows.filter((r) => r.hasMultipleSeller === false).length,
    losingItems: losing.sort((a, b) => (b.gapPct ?? 0) - (a.gapPct ?? 0)),
    all: rows,
  };
}
