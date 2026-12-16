# pazaryeri-mcp

Claude (ve MCP destekleyen diğer istemciler) için **Trendyol** ve **Hepsiburada** satıcı API'lerine bağlanan MCP sunucusu. Birden çok firmanın mağazası tek bir `stores.json` dosyasından yönetilir. API anahtarları yalnızca sizin bilgisayarınızda durur, Claude'a veya sohbete gitmez.

## Neler yapabilir?

| | Trendyol | Hepsiburada |
|---|---|---|
| **Satış ve kampanya raporu** | `trendyol_sales_report`: ciro, adet, iptal oranı, günlük dağılım, en çok satanlar, kampanya bazında satış, indirimi kimin karşıladığı, tahmini komisyon | `hepsiburada_sales_report`: muhasebe kayıtlarından satış, komisyon, kampanya indirimi, reklam ve kargo kesintileri |
| **Buybox** | `trendyol_buybox_report`: sıra, buybox fiyatı, kendi fiyatınızla fark | `hepsiburada_buybox`: rakip satıcı, fiyat, puan, kargo süresi |
| **Kampanyalar** | Siparişlerdeki kampanya/indirim analizi | Satıcı sepet kampanyaları: listeleme, bütçe, limit, yüzde/TL/X al Y öde oluşturma, iptal |
| **Ürün** | Ürün V2 listeleme, temel bilgi, stok-fiyat, içerik (başlık, açıklama, görsel, özellik), varyant ve teslimat güncelleme, arşiv, kilit kaldırma, silme, denetim sonucu | Listingler, katalog ve onay durumu, listing aç/kapa |
| **Fiyat / stok** | Toplu güncelleme + işlem sonucu | Fiyat ve stok yükleme + sonuç |
| **Sipariş** | Order V2 (kişisel veri içermeyen kısa biçim), paket durumu, kargo takip no, tedarik edememe, paket bölme | Paketlenecekler, sipariş detayı, paketler; iptal, kargoda, teslim, teslim edilemeyen, faturası eksik |
| **İade** | Listeleme, ret nedenleri, geçmiş, onay/ret | Listeleme, onay/ret/ön onay |
| **Müşteri soruları** | Listeleme + cevaplama | Listeleme, ayrıntı, sayı + cevaplama |
| **Finans** | Cari ekstre, hakediş ödemeleri, kesinti faturaları (reklam/hizmet), kargo faturası, tazmin | Kayıt bazlı muhasebe (90+ işlem türü), komisyon oranları |
| **Diğer** | Adresler, kargo firmaları, kategori/özellik/marka, webhook yönetimi | — |
| **Ham istek** | `trendyol_request` | `hepsiburada_request` |

**Kampanyaya katılma ve reklam yönetimi:** Trendyol'da kampanya ve reklam, Hepsiburada'da pazaryeri kampanyalarına katılım ve HepsiAd için satıcıya açık API yok. Skill, bu ekranları satıcı panelinde (kullanıcı kendisi giriş yaptıktan sonra, tarayıcı aracıyla) yalnız okuyup satış verisiyle birlikte öneri hazırlamayı ve her işlemi onayla yapmayı tarif eder.

**Güvenlik:** Her mağaza varsayılan olarak **salt okunur**. Fiyat/stok değiştirmek, soru cevaplamak gibi işlemler için kurulum sayfasında "Yazma izni"ni açmanız (ya da `"allowWrite": true`) gerekir. Hata mesajlarında anahtarlar `***` ile gizlenir. Sipariş listesi ve raporlar varsayılan olarak müşteri adı, adres, telefon gibi kişisel verileri döndürmez.

## Kurulum

Gerekli: Node.js 18+

```bash
git clone https://github.com/reklartco/Trendyol-hepsiburada-claude-mcp.git
cd Trendyol-hepsiburada-claude-mcp
npm install        # derlemeyi de yapar (dist/)
```

### 1. Mağaza dosyasını hazırlayın

**Kolay yol — kurulum sayfası:** `npm run setup` çalıştırıp `http://127.0.0.1:4747` adresini açın (ya da Claude'a "mağaza kurulum sayfasını aç" deyin; `open_setup_page` aracı sayfayı başlatır). Mağazaları formdan ekleyin, düzenleyin, silin ve "Bağlantıyı dene" ile salt okunur bir istekle doğrulayın. Sayfa yalnız bu bilgisayardan açılır, kayıtlı anahtarları geri göstermez (boş bırakılan anahtar alanı mevcut değeri korur). Çalışan MCP sunucusu dosya değişikliğini kendiliğinden görür.

Elle düzenlemek isterseniz `stores.example.json` dosyasını kopyalayın ve bilgileri doldurun. Varsayılan konum:

- macOS / Linux: `~/.pazaryeri-mcp/stores.json`
- Windows: `C:\Users\<kullanici>\.pazaryeri-mcp\stores.json`

Başka bir yer için `PAZARYERI_MCP_CONFIG` ortam değişkenini kullanın.

```json
{
  "stores": [
    {
      "id": "1etiket-trendyol",
      "firma": "1Etiket",
      "platform": "trendyol",
      "sellerId": "123456",
      "apiKey": "...",
      "apiSecret": "...",
      "allowWrite": false
    },
    {
      "id": "1etiket-hepsiburada",
      "firma": "1Etiket",
      "platform": "hepsiburada",
      "merchantId": "xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx",
      "serviceKey": "...",
      "userAgent": "gelistirici_kullanici_adi",
      "allowWrite": false
    }
  ]
}
```

**Bilgiler nereden alınır?**

- **Trendyol:** Satıcı Paneli → Hesap Bilgilerim → Entegrasyon Bilgileri: *Satıcı ID*, *API Key*, *API Secret*. Bilgileri yalnızca ana kullanıcı görebilir.
- **Hepsiburada:** Satıcı Paneli → Bilgilerim → Entegrasyon → Entegratör Bilgileri: *Merchant ID* ve *Servis Anahtarı*. `userAgent`, Hepsiburada'nın entegratöre (size) verdiği **geliştirici kullanıcı adıdır**. Müşterinin bu entegratöre yetki vermiş olması gerekir. Yeni servis anahtarı oluşturulursa eskisi hemen geçersiz olur.

İsteğe bağlı alanlar: `env` (Trendyol: `prod` / `stage`, Hepsiburada: `prod` / `sit`), Trendyol için `userAgent` (varsayılan `"{sellerId} - SelfIntegration"`).

Tek mağaza için dosya yerine ortam değişkeni de kullanılabilir: `TRENDYOL_SELLER_ID`, `TRENDYOL_API_KEY`, `TRENDYOL_API_SECRET`, `TRENDYOL_ALLOW_WRITE` / `HEPSIBURADA_MERCHANT_ID`, `HEPSIBURADA_SERVICE_KEY`, `HEPSIBURADA_USER_AGENT`, `HEPSIBURADA_ALLOW_WRITE`.

> `stores.json` dosyasını asla GitHub'a koymayın (`.gitignore` içinde).

### 2. Claude Desktop'a ekleyin

**Kolay yol:** Releases sayfasındaki `pazaryeri-mcp.mcpb` dosyasını çift tıklayın (veya Claude Desktop → Ayarlar → Uzantılar'a sürükleyin) ve `stores.json` dosyanızı seçin.

**Elle:** `claude_desktop_config.json` dosyasına ekleyin:

```json
{
  "mcpServers": {
    "pazaryeri": {
      "command": "node",
      "args": ["C:\\Users\\<kullanici>\\pazaryeri-mcp\\dist\\index.js"],
      "env": { "PAZARYERI_MCP_CONFIG": "C:\\Users\\<kullanici>\\.pazaryeri-mcp\\stores.json" }
    }
  }
}
```

Claude Code için:

```bash
claude mcp add pazaryeri -e PAZARYERI_MCP_CONFIG=/yol/stores.json -- node /yol/pazaryeri-mcp/dist/index.js
```

### 3. Skill (önerilir)

`skill/pazaryeri/SKILL.md`, Claude'a bu araçların nasıl kullanılacağını öğretir: doğru mağazayı seçmek, yazmadan önce onay almak, fiyat/stok güncellemesinden sonra sonucu doğrulamak. `skill/pazaryeri` klasörünü zipleyip Claude → Ayarlar → Yetenekler (Skills) bölümünden yükleyebilirsiniz.

## Örnek istekler

- "Bross Trendyol'un son 7 günlük satış raporunu çıkar, geçen haftayla karşılaştır"
- "Hangi ürünlerde buybox'ı kaybediyoruz, fiyatı ne kadar düşürmemiz gerekir?"
- "3 Al 2 Öde kampanyası bize kazandırıyor mu? Kampanyasız satışlarla karşılaştır ve öneri ver"
- "Bu ayki reklam ve hizmet kesintilerini özetle"
- "1Etiket Trendyol'da bugün gelen yeni siparişleri listele"
- "Stickki'nin cevap bekleyen sorularını getir, cevap taslakları hazırla"
- "Hepsiburada'daki açık sepet kampanyalarımızı ve kalan bütçeyi göster"

## Araçlar

**Genel:** `list_stores`, `open_setup_page`

**Trendyol:** `trendyol_sales_report`, `trendyol_buybox_report`, `trendyol_list_products`, `trendyol_product_details`, `trendyol_update_products`, `trendyol_product_state`, `trendyol_update_price_inventory`, `trendyol_get_batch_result`, `trendyol_list_orders`, `trendyol_update_package_status`, `trendyol_package_action`, `trendyol_list_claims`, `trendyol_claim_info`, `trendyol_claim_action`, `trendyol_list_questions`, `trendyol_answer_question`, `trendyol_settlements`, `trendyol_finance`, `trendyol_seller_info`, `trendyol_webhook`, `trendyol_categories`, `trendyol_request`

**Hepsiburada:** `hepsiburada_sales_report`, `hepsiburada_accounting`, `hepsiburada_commissions`, `hepsiburada_buybox`, `hepsiburada_campaigns`, `hepsiburada_campaign_action`, `hepsiburada_list_listings`, `hepsiburada_listing_state`, `hepsiburada_catalog`, `hepsiburada_update_prices`, `hepsiburada_update_stocks`, `hepsiburada_get_upload_status`, `hepsiburada_list_orders`, `hepsiburada_get_order`, `hepsiburada_list_packages`, `hepsiburada_orders_by_status`, `hepsiburada_claims`, `hepsiburada_claim_action`, `hepsiburada_questions`, `hepsiburada_answer_question`, `hepsiburada_request`

## Geliştirme

```bash
npm run build                      # TypeScript → dist/
npx @anthropic-ai/mcpb pack . pazaryeri-mcp.mcpb   # Claude Desktop uzantısı
```

API dokümanları: [developers.trendyol.com](https://developers.trendyol.com) · [developers.hepsiburada.com](https://developers.hepsiburada.com)

## English

**pazaryeri-mcp** is a Model Context Protocol (MCP) server that connects Claude and other MCP clients to the seller APIs of **Trendyol** and **Hepsiburada**, Turkey's largest marketplaces.

- Multiple stores (brands/clients) from a single `stores.json`; credentials stay on your machine.
- Trendyol (Product V2 / Order V2): sales & campaign report, buybox report, products and content/variant/delivery updates, archive/unlock/delete, price & stock, orders (PII-free compact view), package actions, claims, customer questions, settlements and other financials, webhooks, plus a raw request tool.
- Hepsiburada: sales summary from accounting records, commissions, buybox, seller basket campaigns (list/create/cancel), listings and catalog, price & stock, orders and packages by status, claims, customer questions, plus a raw request tool.
- A local setup page (`npm run setup` or the `open_setup_page` tool) to add and test stores from the browser.
- Every store is **read-only by default**; set `"allowWrite": true` to enable changes. Secrets are masked in error messages.
- Ships as a one-click Claude Desktop extension (`.mcpb`, see Releases) and includes a companion skill (`skill/pazaryeri`).

Install: `npm install`, create `~/.pazaryeri-mcp/stores.json` from `stores.example.json`, then add `node dist/index.js` to your MCP client (or install the `.mcpb`).

This is an unofficial project and is not affiliated with Trendyol or Hepsiburada.

## Lisans

MIT
