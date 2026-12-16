#!/usr/bin/env node
/**
 * Yerel kurulum sayfası: mağazaları tarayıcıdan ekle / düzenle / sil, bağlantıyı dene.
 * Yalnız 127.0.0.1'e bağlanır; sırlar sayfaya hiç geri gönderilmez (boş bırakılan alan = mevcut değer korunur).
 *
 *   node dist/setup.js            → http://127.0.0.1:4747
 *   MCP içinden: open_setup_page aracı
 */
import { createServer, type IncomingMessage, type ServerResponse, type Server } from "node:http";
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { randomBytes } from "node:crypto";
import { pathToFileURL } from "node:url";
import { configPath, loadStores, secretsOf, type Store } from "./config.js";
import { TrendyolClient } from "./trendyol.js";
import { HepsiburadaClient } from "./hepsiburada.js";

export const DEFAULT_SETUP_PORT = 4747;
const SECRET_KEYS = ["apiKey", "apiSecret", "serviceKey"] as const;
const ALLOWED_KEYS = new Set(["id", "firma", "platform", "env", "allowWrite", "sellerId", "apiKey", "apiSecret", "userAgent", "merchantId", "serviceKey"]);

// ---------- dosya ----------
function readRaw(): any[] {
  const p = configPath();
  if (!existsSync(p)) return [];
  const raw = JSON.parse(readFileSync(p, "utf8"));
  const list = Array.isArray(raw) ? raw : raw.stores;
  return Array.isArray(list) ? list : [];
}
function writeRaw(list: any[]) {
  const p = configPath();
  mkdirSync(dirname(p), { recursive: true });
  const tmp = p + ".tmp";
  writeFileSync(tmp, JSON.stringify({ stores: list }, null, 2) + "\n", "utf8");
  renameSync(tmp, p);
}
const isPlaceholder = (v: unknown) => typeof v !== "string" || v.trim() === "" || /^(BURAYA_|TRENDYOL_|HEPSIBURADA_|FIRMA_ADI)/.test(v);

/** Sayfaya giden özet: sırlar yok, yalnız "dolu mu" bilgisi */
function summary() {
  let error: string | null = null;
  try {
    loadStores();
  } catch (e: any) {
    error = String(e?.message ?? e);
  }
  const stores = readRaw().map((s) => {
    const filled: Record<string, boolean> = {};
    const keys = s.platform === "trendyol" ? ["apiKey", "apiSecret"] : ["serviceKey", "userAgent"];
    for (const k of keys) filled[k] = !isPlaceholder(s[k]);
    const idField = s.platform === "trendyol" ? "sellerId" : "merchantId";
    return {
      id: s.id ?? "",
      firma: s.firma ?? "",
      platform: s.platform ?? "",
      env: s.env ?? "prod",
      allowWrite: !!s.allowWrite,
      sellerId: s.sellerId != null ? String(s.sellerId) : "",
      merchantId: s.merchantId ?? "",
      userAgent: s.platform === "hepsiburada" ? (s.userAgent ?? "") : "",
      secrets: filled,
      incomplete: isPlaceholder(String(s[idField] ?? "")) || Object.values(filled).some((v) => !v),
    };
  });
  return { configFile: configPath(), error, stores };
}

/** Formdan gelen kaydı mevcut kayıtla birleştirir; boş sır alanı = eskisini koru */
function merge(input: any, existing: any | undefined): any {
  const out: any = { ...(existing ?? {}) };
  for (const [k, v] of Object.entries(input ?? {})) {
    if (!ALLOWED_KEYS.has(k)) continue;
    if ((SECRET_KEYS as readonly string[]).includes(k) && (v === "" || v == null)) continue;
    out[k] = typeof v === "string" ? v.trim() : v;
  }
  if (!out.firma) delete out.firma;
  if (out.platform === "trendyol") {
    delete out.merchantId; delete out.serviceKey;
    if (!out.userAgent) delete out.userAgent;
    if (out.env !== "stage") delete out.env;
  } else if (out.platform === "hepsiburada") {
    delete out.sellerId; delete out.apiKey; delete out.apiSecret;
    if (out.env !== "sit") delete out.env;
  }
  out.allowWrite = !!out.allowWrite;
  return out;
}

function validateOne(s: any) {
  if (!/^[a-z0-9][a-z0-9-_]*$/i.test(s.id ?? "")) throw new Error("Mağaza id'si harf, rakam, - ve _ içermeli (ör. menup-trendyol).");
  const need = s.platform === "trendyol" ? ["sellerId", "apiKey", "apiSecret"] : s.platform === "hepsiburada" ? ["merchantId", "serviceKey", "userAgent"] : null;
  if (!need) throw new Error("Platform seçin.");
  const missing = need.filter((k) => isPlaceholder(s[k] != null ? String(s[k]) : ""));
  if (missing.length) throw new Error(`Eksik alan: ${missing.join(", ")}`);
}

function redact(msg: string, s: any) {
  let out = msg;
  for (const v of secretsOf(s as Store)) if (v && v.length > 3) out = out.split(v).join("•••");
  return out;
}

async function testStore(s: any): Promise<string> {
  validateOne(s);
  if (s.platform === "trendyol") {
    const r: any = await new TrendyolClient(s).listProducts({ page: 0, size: 1 });
    return `Bağlantı tamam — ${r?.totalElements ?? "?"} ürün görünüyor.`;
  }
  const r: any = await new HepsiburadaClient(s).listListings({ offset: 0, limit: 1 });
  return `Bağlantı tamam — ${r?.totalCount ?? r?.TotalCount ?? "?"} listeleme görünüyor.`;
}

// ---------- http ----------
function send(res: ServerResponse, code: number, body: unknown, type = "application/json; charset=utf-8") {
  res.writeHead(code, { "content-type": type, "cache-control": "no-store", "x-content-type-options": "nosniff" });
  res.end(typeof body === "string" ? body : JSON.stringify(body));
}
async function readBody(req: IncomingMessage): Promise<any> {
  let data = "";
  for await (const chunk of req) {
    data += chunk;
    if (data.length > 100_000) throw new Error("İstek çok büyük");
  }
  return data ? JSON.parse(data) : {};
}

export function startSetupServer(port = DEFAULT_SETUP_PORT, onChange?: () => void): Promise<{ url: string; server: Server }> {
  const token = randomBytes(16).toString("hex");
  const server = createServer(async (req, res) => {
    try {
      // DNS rebinding'e karşı: yalnız yerel Host başlığı
      const host = (req.headers.host ?? "").replace(/:\d+$/, "");
      if (!["127.0.0.1", "localhost", "[::1]"].includes(host)) return send(res, 403, { error: "Yalnız yerel erişim" });
      const url = new URL(req.url ?? "/", "http://127.0.0.1");

      if (req.method === "GET" && url.pathname === "/") return send(res, 200, PAGE.replace("__TOKEN__", token), "text/html; charset=utf-8");
      if (!url.pathname.startsWith("/api/")) return send(res, 404, { error: "Yok" });
      if (req.headers["x-setup-token"] !== token) return send(res, 403, { error: "Sayfayı yenileyin" });

      if (req.method === "GET" && url.pathname === "/api/stores") return send(res, 200, summary());

      if (req.method === "POST" && url.pathname === "/api/stores") {
        const body = await readBody(req);
        const list = readRaw();
        const originalId: string = body.originalId || body.store?.id;
        const idx = list.findIndex((s) => s.id === originalId);
        const merged = merge(body.store, idx >= 0 ? list[idx] : undefined);
        validateOne(merged);
        if (list.some((s, i) => s.id === merged.id && i !== idx)) throw new Error(`"${merged.id}" id'si zaten kullanılıyor.`);
        if (idx >= 0) list[idx] = merged;
        else list.push(merged);
        writeRaw(list);
        onChange?.();
        return send(res, 200, { ok: true, message: `"${merged.id}" kaydedildi.`, ...summary() });
      }

      if (req.method === "POST" && url.pathname === "/api/test") {
        const body = await readBody(req);
        const existing = readRaw().find((s) => s.id === (body.originalId || body.store?.id));
        const merged = merge(body.store, existing);
        try {
          return send(res, 200, { ok: true, message: await testStore(merged) });
        } catch (e: any) {
          return send(res, 200, { ok: false, message: redact(String(e?.message ?? e), merged) });
        }
      }

      if (req.method === "DELETE" && url.pathname === "/api/stores") {
        const id = url.searchParams.get("id");
        const list = readRaw();
        const next = list.filter((s) => s.id !== id);
        if (next.length === list.length) throw new Error("Mağaza bulunamadı.");
        writeRaw(next);
        onChange?.();
        return send(res, 200, { ok: true, message: `"${id}" silindi.`, ...summary() });
      }
      return send(res, 404, { error: "Yok" });
    } catch (e: any) {
      return send(res, 400, { error: String(e?.message ?? e) });
    }
  });

  return new Promise((resolveP, reject) => {
    const tryListen = (p: number, fallback: boolean) => {
      server.once("error", (err: any) => {
        if (err.code === "EADDRINUSE" && fallback) tryListen(0, false);
        else reject(err);
      });
      server.listen(p, "127.0.0.1", () => {
        const addr = server.address();
        const actual = typeof addr === "object" && addr ? addr.port : p;
        resolveP({ url: `http://127.0.0.1:${actual}/`, server });
      });
    };
    tryListen(port, true);
  });
}

// ---------- sayfa ----------
const PAGE = /* html */ `<!doctype html>
<html lang="tr"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Pazaryeri MCP — Mağazalar</title>
<style>
  :root{--ink:#1d1d1b;--mute:#6b6b66;--line:#e3e1dc;--bg:#faf9f6;--card:#fff;--ok:#2f6b3a;--bad:#a3361f;--acc:#1d1d1b}
  *{box-sizing:border-box}
  body{margin:0;font:14px/1.5 system-ui,-apple-system,"Segoe UI",sans-serif;color:var(--ink);background:var(--bg)}
  main{max-width:880px;margin:0 auto;padding:28px 20px 60px}
  h1{font-size:20px;margin:0 0 2px} h2{font-size:15px;margin:28px 0 10px}
  .sub{color:var(--mute);font-size:13px;word-break:break-all}
  table{width:100%;border-collapse:collapse;background:var(--card);border:1px solid var(--line)}
  th,td{text-align:left;padding:9px 12px;border-bottom:1px solid var(--line);vertical-align:middle}
  th{font-size:12px;color:var(--mute);font-weight:600}
  tr:last-child td{border-bottom:0}
  .tag{display:inline-block;padding:1px 7px;border:1px solid var(--line);border-radius:4px;font-size:12px}
  .warn{color:var(--bad)} .good{color:var(--ok)}
  form{background:var(--card);border:1px solid var(--line);padding:18px;display:grid;grid-template-columns:1fr 1fr;gap:14px 18px}
  label{display:flex;flex-direction:column;gap:4px;font-size:13px;font-weight:600}
  label small{font-weight:400;color:var(--mute)}
  input,select{font:inherit;padding:7px 9px;border:1px solid #cfcdc6;border-radius:4px;background:#fff}
  input:focus,select:focus{outline:2px solid #9bb4d6;outline-offset:0;border-color:#9bb4d6}
  .full{grid-column:1/-1} .row{display:flex;gap:8px;align-items:center;flex-wrap:wrap}
  .check{flex-direction:row;align-items:center;gap:8px;font-weight:400}
  button{font:inherit;padding:7px 14px;border-radius:4px;border:1px solid var(--acc);background:var(--acc);color:#fff;cursor:pointer}
  button.ghost{background:#fff;color:var(--ink);border-color:#cfcdc6}
  button.link{background:none;border:0;color:var(--ink);text-decoration:underline;padding:0 4px}
  button:disabled{opacity:.5;cursor:default}
  #msg{min-height:20px;font-size:13px}
  [data-p]{display:none} form[data-plat=trendyol] [data-p=trendyol],form[data-plat=hepsiburada] [data-p=hepsiburada]{display:flex}
  .empty{color:var(--mute);padding:14px}
</style></head><body><main>
<h1>Pazaryeri MCP — Mağazalar</h1>
<div class="sub">Dosya: <span id="file"></span></div>
<div id="cfgerr" class="warn"></div>

<h2>Kayıtlı mağazalar</h2>
<table><thead><tr><th>Mağaza</th><th>Platform</th><th>Satıcı / Merchant</th><th>Durum</th><th></th></tr></thead><tbody id="list"></tbody></table>

<h2 id="ftitle">Yeni mağaza</h2>
<form id="f" data-plat="trendyol" autocomplete="off">
  <input type="hidden" name="originalId">
  <label>Platform<select name="platform"><option value="trendyol">Trendyol</option><option value="hepsiburada">Hepsiburada</option></select></label>
  <label>Firma<input name="firma" placeholder="ör. Men Up"></label>
  <label class="full">Mağaza id'si <small>Claude'un kullanacağı kısa ad, ör. menup-trendyol</small><input name="id" required></label>

  <label data-p="trendyol">Satıcı ID (Seller ID)<input name="sellerId" inputmode="numeric"></label>
  <label data-p="trendyol">Ortam<select name="envTy"><option value="prod">Canlı</option><option value="stage">Test (stage)</option></select></label>
  <label data-p="trendyol">API Key<input name="apiKey" type="password"></label>
  <label data-p="trendyol">API Secret<input name="apiSecret" type="password"></label>

  <label data-p="hepsiburada">Merchant ID<input name="merchantId"></label>
  <label data-p="hepsiburada">Ortam<select name="envHb"><option value="prod">Canlı</option><option value="sit">Test (sit)</option></select></label>
  <label data-p="hepsiburada">Servis anahtarı<input name="serviceKey" type="password"></label>
  <label data-p="hepsiburada">Geliştirici kullanıcı adı <small>User-Agent</small><input name="userAgent"></label>

  <label class="check full"><input type="checkbox" name="allowWrite"> Yazma izni (fiyat/stok, sipariş durumu, soru cevaplama). Kapalıysa yalnız okur.</label>
  <div class="sub full" id="keephint" hidden>Anahtar alanlarını boş bırakırsanız kayıtlı değer korunur.</div>
  <div class="row full">
    <button type="submit">Kaydet</button>
    <button type="button" class="ghost" id="test">Bağlantıyı dene</button>
    <button type="button" class="ghost" id="clear">Temizle</button>
    <span id="msg"></span>
  </div>
</form>
</main>
<script>
const TOKEN="__TOKEN__", f=document.getElementById("f"), msg=document.getElementById("msg");
let data={stores:[]};
const api=(m,u,b)=>fetch(u,{method:m,headers:{"x-setup-token":TOKEN,"content-type":"application/json"},body:b?JSON.stringify(b):undefined}).then(async r=>{const j=await r.json();if(!r.ok)throw new Error(j.error||r.statusText);return j});
const esc=s=>String(s??"").replace(/[&<>"]/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;"}[c]));
function say(t,good){msg.textContent=t;msg.className=good===undefined?"":good?"good":"warn"}
function render(d){
  data=d;document.getElementById("file").textContent=d.configFile;
  document.getElementById("cfgerr").textContent=d.error?"Yapılandırma hatası: "+d.error:"";
  const tb=document.getElementById("list");
  tb.innerHTML=d.stores.length?d.stores.map((s,i)=>\`<tr><td><b>\${esc(s.firma||"—")}</b><div class="sub">\${esc(s.id)}</div></td>
    <td><span class="tag">\${s.platform==="trendyol"?"Trendyol":"Hepsiburada"}</span>\${s.env!=="prod"?' <span class="tag">'+esc(s.env)+'</span>':""}</td>
    <td>\${esc(s.sellerId||s.merchantId)}</td>
    <td>\${s.incomplete?'<span class="warn">Eksik bilgi</span>':'<span class="good">Hazır</span>'}\${s.allowWrite?' · yazma açık':' · salt okunur'}</td>
    <td><button class="link" data-edit="\${i}">Düzenle</button><button class="link" data-del="\${i}">Sil</button></td></tr>\`).join(""):'<tr><td colspan="5" class="empty">Henüz mağaza yok.</td></tr>';
}
function formStore(){
  const v=n=>f.elements[n].value.trim(), p=v("platform");
  const s={platform:p,id:v("id"),firma:v("firma"),allowWrite:f.elements.allowWrite.checked};
  if(p==="trendyol")Object.assign(s,{sellerId:v("sellerId"),apiKey:v("apiKey"),apiSecret:v("apiSecret"),env:v("envTy")});
  else Object.assign(s,{merchantId:v("merchantId"),serviceKey:v("serviceKey"),userAgent:v("userAgent"),env:v("envHb")});
  return {originalId:v("originalId"),store:s};
}
function fill(s){
  f.reset();say("");
  const e=f.elements;
  if(s){e.originalId.value=s.id;e.platform.value=s.platform;e.id.value=s.id;e.firma.value=s.firma;
    e.sellerId.value=/^BURAYA_/.test(s.sellerId)?"":s.sellerId;e.merchantId.value=/^BURAYA_/.test(s.merchantId)?"":s.merchantId;
    e.userAgent.value=/^(HEPSIBURADA_|BURAYA_)/.test(s.userAgent)?"":s.userAgent;e.allowWrite.checked=s.allowWrite;
    if(s.platform==="trendyol")e.envTy.value=s.env;else e.envHb.value=s.env;}
  else e.originalId.value="";
  f.dataset.plat=e.platform.value;
  document.getElementById("ftitle").textContent=s?"Düzenle: "+s.id:"Yeni mağaza";
  document.getElementById("keephint").hidden=!s;
  if(s)f.scrollIntoView({behavior:"smooth"});
}
f.elements.platform.onchange=()=>f.dataset.plat=f.elements.platform.value;
document.getElementById("clear").onclick=()=>fill(null);
document.getElementById("list").onclick=async ev=>{
  const ei=ev.target.dataset.edit, di=ev.target.dataset.del;
  if(ei!==undefined)fill(data.stores[ei]);
  if(di!==undefined){const s=data.stores[di];if(!confirm('"'+s.id+'" silinsin mi?'))return;
    try{const r=await api("DELETE","/api/stores?id="+encodeURIComponent(s.id));render(r);fill(null);say(r.message,true)}catch(e){say(e.message,false)}}
};
f.onsubmit=async ev=>{ev.preventDefault();
  try{const r=await api("POST","/api/stores",formStore());render(r);const id=formStore().store.id;fill(r.stores.find(s=>s.id===id));say(r.message+" Claude bir sonraki istekte yeni ayarı kullanır.",true)}catch(e){say(e.message,false)}};
document.getElementById("test").onclick=async ev=>{const b=ev.target;b.disabled=true;say("Deneniyor…");
  try{const r=await api("POST","/api/test",formStore());say(r.message,r.ok)}catch(e){say(e.message,false)}finally{b.disabled=false}};
api("GET","/api/stores").then(d=>{render(d);const first=d.stores.find(s=>s.incomplete);if(first)fill(first)}).catch(e=>say(e.message,false));
</script></body></html>`;

// ---------- doğrudan çalıştırma ----------
if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  const port = Number(process.env.PORT) || DEFAULT_SETUP_PORT;
  startSetupServer(port).then(({ url }) => console.log(`Mağaza kurulum sayfası: ${url}  (${configPath()})`));
}
