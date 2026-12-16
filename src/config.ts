import { readFileSync, existsSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";

export type TrendyolStore = {
  id: string;
  firma?: string;
  platform: "trendyol";
  sellerId: string;
  apiKey: string;
  apiSecret: string;
  /** "prod" (varsayılan) veya "stage" */
  env?: "prod" | "stage";
  /** Varsayılan: Trendyol'un istediği "{sellerId} - SelfIntegration" */
  userAgent?: string;
  /** Yazma işlemlerine (fiyat/stok, sipariş durumu, soru cevaplama) izin ver. Varsayılan false. */
  allowWrite?: boolean;
};

export type HepsiburadaStore = {
  id: string;
  firma?: string;
  platform: "hepsiburada";
  merchantId: string;
  /** Satıcı Paneli > Bilgilerim > Entegrasyon > Entegratör Bilgileri'ndeki servis anahtarı */
  serviceKey: string;
  /** Hepsiburada'nın entegratöre verdiği geliştirici kullanıcı adı (User-Agent başlığı) */
  userAgent: string;
  /** "prod" (varsayılan) veya "sit" (test ortamı) */
  env?: "prod" | "sit";
  allowWrite?: boolean;
};

export type Store = TrendyolStore | HepsiburadaStore;

export function configPath(): string {
  const fromEnv = process.env.PAZARYERI_MCP_CONFIG;
  if (fromEnv) return resolve(fromEnv);
  return join(homedir(), ".pazaryeri-mcp", "stores.json");
}

function storesFromEnv(): Store[] {
  const out: Store[] = [];
  const e = process.env;
  if (e.TRENDYOL_SELLER_ID && e.TRENDYOL_API_KEY && e.TRENDYOL_API_SECRET) {
    out.push({
      id: e.TRENDYOL_STORE_ID || "trendyol",
      platform: "trendyol",
      sellerId: e.TRENDYOL_SELLER_ID,
      apiKey: e.TRENDYOL_API_KEY,
      apiSecret: e.TRENDYOL_API_SECRET,
      env: e.TRENDYOL_ENV === "stage" ? "stage" : "prod",
      allowWrite: e.TRENDYOL_ALLOW_WRITE === "true",
    });
  }
  if (e.HEPSIBURADA_MERCHANT_ID && e.HEPSIBURADA_SERVICE_KEY && e.HEPSIBURADA_USER_AGENT) {
    out.push({
      id: e.HEPSIBURADA_STORE_ID || "hepsiburada",
      platform: "hepsiburada",
      merchantId: e.HEPSIBURADA_MERCHANT_ID,
      serviceKey: e.HEPSIBURADA_SERVICE_KEY,
      userAgent: e.HEPSIBURADA_USER_AGENT,
      env: e.HEPSIBURADA_ENV === "sit" ? "sit" : "prod",
      allowWrite: e.HEPSIBURADA_ALLOW_WRITE === "true",
    });
  }
  return out;
}

function validate(s: any, i: number): Store {
  const where = `stores[${i}]${s?.id ? ` (${s.id})` : ""}`;
  if (!s || typeof s !== "object") throw new Error(`${where}: geçersiz kayıt`);
  if (!s.id) throw new Error(`${where}: "id" zorunlu`);
  if (s.platform === "trendyol") {
    for (const k of ["sellerId", "apiKey", "apiSecret"]) if (!s[k]) throw new Error(`${where}: "${k}" zorunlu`);
    s.sellerId = String(s.sellerId);
  } else if (s.platform === "hepsiburada") {
    for (const k of ["merchantId", "serviceKey", "userAgent"]) if (!s[k]) throw new Error(`${where}: "${k}" zorunlu`);
  } else {
    throw new Error(`${where}: "platform" "trendyol" veya "hepsiburada" olmalı`);
  }
  return s as Store;
}

export function loadStores(): Store[] {
  const stores: Store[] = [];
  const p = configPath();
  if (existsSync(p)) {
    const raw = JSON.parse(readFileSync(p, "utf8"));
    const list = Array.isArray(raw) ? raw : raw.stores;
    if (!Array.isArray(list)) throw new Error(`${p}: "stores" dizisi bulunamadı`);
    list.forEach((s: any, i: number) => stores.push(validate(s, i)));
  }
  for (const s of storesFromEnv()) if (!stores.some((x) => x.id === s.id)) stores.push(s);
  const ids = new Set<string>();
  for (const s of stores) {
    if (ids.has(s.id)) throw new Error(`Aynı id iki kez kullanılmış: ${s.id}`);
    ids.add(s.id);
  }
  return stores;
}

/** Sırları asla dışarı vermeyen özet */
export function publicView(s: Store) {
  const base = { id: s.id, firma: s.firma ?? null, platform: s.platform, env: s.env ?? "prod", allowWrite: !!s.allowWrite };
  return s.platform === "trendyol" ? { ...base, sellerId: s.sellerId } : { ...base, merchantId: s.merchantId };
}

export function secretsOf(s: Store): string[] {
  return s.platform === "trendyol" ? [s.apiKey, s.apiSecret] : [s.serviceKey];
}
