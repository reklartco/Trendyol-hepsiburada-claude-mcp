# pazaryeri-mcp

Claude (ve MCP destekleyen diğer istemciler) için **Trendyol** ve **Hepsiburada** satıcı API'lerine bağlanan MCP sunucusu. Birden çok firmanın mağazası tek bir `stores.json` dosyasından yönetilir. API anahtarları yalnızca sizin bilgisayarınızda durur, Claude'a veya sohbete gitmez.

## Neler yapabilir?

| Trendyol | Hepsiburada |
|---|---|
| Ürünleri listeleme (barkod, stok kodu, onay durumu) | Listingleri listeleme (fiyat, stok, satılabilirlik) |
| Fiyat ve stok güncelleme + toplu işlem sonucu | Fiyat güncelleme, stok güncelleme + yükleme sonucu |
| Sipariş paketlerini listeleme | Paketlenecek siparişler, sipariş detayı |
| Paket durumu: Picking / Invoiced | Paketleri ve kargo barkodlarını listeleme |
| İade talepleri | — |
| Müşteri soruları + cevaplama | — |
| Cari hesap ekstresi (hakediş) | — |
| Kategori, özellik ve marka sorgulama | — |
| `trendyol_request`: diğer tüm uç noktalar | `hepsiburada_request`: paketleme, kargo, iptal, fatura, iade, Satıcıya Sor, katalog |

**Güvenlik:** Her mağaza varsayılan olarak **salt okunur**. Fiyat/stok değiştirmek, soru cevaplamak gibi işlemler için o mağazaya `"allowWrite": true` eklemeniz gerekir. Hata mesajlarında anahtarlar `***` ile gizlenir.

## Kurulum

Gerekli: Node.js 18+

```bash
git clone https://github.com/reklartco/Trendyol-hepsiburada-claude-mcp.git
cd Trendyol-hepsiburada-claude-mcp
npm install        # derlemeyi de yapar (dist/)
```

### 1. Mağaza dosyasını hazırlayın

`stores.example.json` dosyasını kopyalayın ve bilgileri doldurun. Varsayılan konum:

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

- "1Etiket Trendyol'da bugün gelen yeni siparişleri listele"
- "Stickki'nin cevap bekleyen Trendyol sorularını getir, cevap taslakları hazırla"
- "Bross Hepsiburada'da ABC-123 stok kodlu ürünün stoğunu 25 yap"
- "Men Up Trendyol'daki tüm ürünlere %10 indirim uygula, önce listeyi göster"
- "Geçen 15 günün Trendyol hakedişini özetle"

## Araçlar

`list_stores`, `trendyol_list_products`, `trendyol_update_price_inventory`, `trendyol_get_batch_result`, `trendyol_list_orders`, `trendyol_update_package_status`, `trendyol_list_claims`, `trendyol_list_questions`, `trendyol_answer_question`, `trendyol_settlements`, `trendyol_categories`, `trendyol_request`, `hepsiburada_list_listings`, `hepsiburada_update_prices`, `hepsiburada_update_stocks`, `hepsiburada_get_upload_status`, `hepsiburada_list_orders`, `hepsiburada_get_order`, `hepsiburada_list_packages`, `hepsiburada_request`

## Geliştirme

```bash
npm run build                      # TypeScript → dist/
npx @anthropic-ai/mcpb pack . pazaryeri-mcp.mcpb   # Claude Desktop uzantısı
```

API dokümanları: [developers.trendyol.com](https://developers.trendyol.com) · [developers.hepsiburada.com](https://developers.hepsiburada.com)

## English

**pazaryeri-mcp** is a Model Context Protocol (MCP) server that connects Claude and other MCP clients to the seller APIs of **Trendyol** and **Hepsiburada**, Turkey's largest marketplaces.

- Multiple stores (brands/clients) from a single `stores.json`; credentials stay on your machine.
- Trendyol: products, price & stock updates (with batch result checks), orders, package status, claims, customer questions & answers, settlements, categories/brands, plus a raw request tool.
- Hepsiburada: listings, price & stock uploads (with upload status), orders, order details, packages, plus a raw request tool for any other endpoint.
- Every store is **read-only by default**; set `"allowWrite": true` to enable changes. Secrets are masked in error messages.
- Ships as a one-click Claude Desktop extension (`.mcpb`, see Releases) and includes a companion skill (`skill/pazaryeri`).

Install: `npm install`, create `~/.pazaryeri-mcp/stores.json` from `stores.example.json`, then add `node dist/index.js` to your MCP client (or install the `.mcpb`).

This is an unofficial project and is not affiliated with Trendyol or Hepsiburada.

## Lisans

MIT
