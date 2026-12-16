---
name: pazaryeri
description: Trendyol ve Hepsiburada mağaza işleri — sipariş, iade, müşteri soruları, ürün ve içerik düzenleme, fiyat/stok, buybox, kampanya ve indirim analizi, komisyon, cari ekstre, satış raporu ve öneriler (kampanyaya katılma, fiyat, reklam). Kullanıcı bir firmanın Trendyol/Hepsiburada siparişlerini, satışlarını, kampanyalarını, reklamlarını, stoklarını, fiyatlarını, sorularını sorduğunda, rapor/öneri istediğinde veya güncelleme yapmak istediğinde kullan. pazaryeri-mcp araçlarını gerektirir.
---

# Pazaryeri (Trendyol + Hepsiburada)

Bu skill `pazaryeri-mcp` sunucusunun araçlarıyla (`list_stores`, `trendyol_*`, `hepsiburada_*`) çalışır. Araçlar yoksa kullanıcıya pazaryeri-mcp eklentisinin kurulu ve açık olması gerektiğini söyle. API anahtarı isteme: anahtarlar kullanıcının bilgisayarındaki stores.json dosyasında durur.

## 1. Önce mağazayı bul
- Her işin başında `list_stores` çağır. Kullanıcı firma adını söylediğinde (ör. "Bross Trendyol") `firma` ve `platform` alanlarından doğru `id`'yi seç.
- Firmanın hem Trendyol hem Hepsiburada mağazası varsa ve kullanıcı platform belirtmediyse, okuma işlerinde ikisine de bak; yazma işlerinde hangisi olduğunu sor.
- Mağaza listede yoksa ya da bilgiler şablon değerdeyse (`BURAYA_...`) uydurma: `open_setup_page` ile kurulum sayfasını aç, adresi kullanıcıya ver; bilgileri kullanıcı kendisi girer. Anahtarları sohbette isteme.

## 2. Okuma işleri (onaysız yapılır)
| İstek | Araç |
|---|---|
| Satış özeti, ciro, en çok satanlar, kampanya/indirim etkisi | `trendyol_sales_report` · `hepsiburada_sales_report` |
| Buybox durumu, rakip fiyat farkı | `trendyol_buybox_report` · `hepsiburada_buybox` (rakip satıcı adı, fiyat, puan) |
| Satıcı kampanyaları (sepet indirimi), bütçe, limitler | `hepsiburada_campaigns` (Trendyol'da API yok, bkz. bölüm 4) |
| Yeni / bekleyen Trendyol siparişleri | `trendyol_list_orders` status=Created (veya Picking) |
| İadeler | `trendyol_list_claims`, ayrıntı `trendyol_claim_info` · `hepsiburada_claims` |
| Cevap bekleyen sorular | `trendyol_list_questions` status=WAITING_FOR_ANSWER · `hepsiburada_questions` |
| Ürün, stok, fiyat | `trendyol_list_products`, `trendyol_product_details` (base / inventory / audits) · `hepsiburada_list_listings`, `hepsiburada_catalog` |
| Hakediş, cari, kesintiler | `trendyol_settlements` (Sale, Return, Discount, Coupon, TYDiscount… en fazla 15 gün), `trendyol_finance` (PaymentOrder, DeductionInvoices = reklam/hizmet/kargo kesintileri, cargoInvoice, compensation) · `hepsiburada_accounting` |
| Komisyon | sipariş satırlarındaki oran (`trendyol_sales_report` tahmini) · `hepsiburada_commissions` |
| Adresler, kargo firmaları, webhook'lar | `trendyol_seller_info` |
| Hepsiburada siparişleri / paketleri | `hepsiburada_list_orders` (paketlenecek), `hepsiburada_get_order`, `hepsiburada_list_packages`, `hepsiburada_orders_by_status` (cancelled, shipped, delivered, undelivered, missing-invoice…) |

- Tarihleri `2026-12-01` biçiminde ver; Türkiye saatiyle yorumlanır. Trendyol siparişleri en fazla ~1 ay geriye verir; rapor araçları aralığı kendisi parçalar.
- Büyük sipariş listelerini ham çekme; özet için rapor araçlarını kullan. `trendyol_list_orders` varsayılan olarak kişisel veri içermeyen kısa biçim döner; müşteri bilgisi yalnız kargo/fatura işi için gerekiyorsa `detail=full` kullan.
- Sonuçları ham JSON değil, kısa tablolarla ver. Adres, telefon, e-posta, TCKN gibi kişisel bilgileri kullanıcı istemedikçe yazma.

## 3. Öneri hazırlama
Kullanıcı "ne yapalım", "öneri", "kampanyaya katılalım mı", "fiyat ne olmalı" dediğinde:

1. **Veriyi topla:** `*_sales_report` (son 7 ve son 30 gün, karşılaştır), buybox (`trendyol_buybox_report`, `hepsiburada_buybox`), reklam ve hizmet kesintileri (Trendyol `trendyol_finance` DeductionInvoices; Hepsiburada `hepsiburada_accounting` AdSharingExpense, MarketingExpense), komisyon, Hepsiburada'da açık satıcı kampanyaları (`hepsiburada_campaigns`).
2. **Bak:**
   - Kampanya payı (`campaigns.revenueSharePct`) ve satıcının karşıladığı indirim oranı. İndirimin kâra etkisi: `sellerFundedDiscount` + `estCommission` cironun ne kadarı?
   - Kampanyasız satılan ürünler (salesCampaignId "yok") ile kampanyalı ürünlerin adet ve ortalama fiyat farkı.
   - Buybox: `losingItems` (sıra > 1) ve fark yüzdesi; rakipsiz ürünlerde gereksiz indirim.
   - İptal oranı (%3 üstü dikkat), stok azalan çok satanlar, günlük düşüş/artış.
3. **Öner, uygulama:** Her öneriyi gerekçesi ve beklenen etkisiyle yaz ("X ürününde buybox farkı %4, fiyatı 599,90'a çekersek buybox'a girer; marj şu kadar düşer"). Maliyet bilgisi yoksa kâr hesabını varsayım olarak belirt ve kullanıcıdan ürün maliyetini iste.
4. Kampanyaya katılma ve reklam bütçesi kararları kullanıcının; sen yalnız önerirsin. Hepsiburada'da satıcı kampanyası kullanıcı onayıyla `hepsiburada_campaign_action` ile açılabilir (önce `hepsiburada_campaigns` view=limits ve budgets).

## 4. Satıcı paneli: kampanyalar ve reklamlar (API'de yok)
Trendyol'da kampanyalar (pazaryerinin düzenlediği ve satıcı kampanyaları) ve reklamlar; Hepsiburada'da pazaryerinin düzenlediği kampanyalara katılım ve reklam (HepsiAd) için satıcıya API yoktur. Bunlar için:
- Tarayıcı aracı varsa (Claude in Chrome ya da uygulama içi tarayıcı) kullanıcıdan satıcı paneline **kendisinin giriş yapmasını** iste (partner.trendyol.com / merchant.hepsiburada.com). Şifre ve doğrulama kodunu asla sen girme.
- Kampanyalar ve Reklam sayfalarını **yalnız oku**: açık kampanyalar (koşul, indirim oranı, komisyon indirimi, tarih), reklam kampanyaları (harcama, gösterim, tıklama, satış, ROAS). Okuduğunu bölüm 3'teki satış verisiyle birleştirip öner.
- Katılma, bütçe artırma, kampanya başlatma gibi para/fiyat etkileyen her tıklamadan önce ne yapılacağını, tutarı ve etkisini yazıp kullanıcıdan açık onay al. Onay yoksa tıklama.
- Tarayıcı aracı yoksa kullanıcıdan ilgili sayfanın ekran görüntüsünü veya dışa aktarılan Excel'i iste.

## 5. Yazma işleri (her seferinde onay al)
Fiyat/stok, ürün içeriği (`trendyol_update_products`), arşiv/kilit/silme (`trendyol_product_state`), paket işlemleri (`trendyol_update_package_status`, `trendyol_package_action`), iade onay/ret (`trendyol_claim_action`, `hepsiburada_claim_action`), soru cevaplama (`trendyol_answer_question`, `hepsiburada_answer_question`), listing aç/kapa (`hepsiburada_listing_state`), satıcı kampanyası (`hepsiburada_campaign_action`), webhook (`trendyol_webhook`) ve `*_request` ile GET dışı istekler gerçek veriyi değiştirir.

1. Değişikliği tablo olarak göster: mağaza, barkod/SKU, eski değer → yeni değer. Eski değeri önce okuma aracıyla çek.
2. Açık onay al ("evet, güncelle"). Onay olmadan yazma aracını çağırma. Toplu indirimlerde hesaplanan yeni fiyatları tek tek göster.
3. Geri alınamayanlarda (ürün silme, tedarik edememe iptali, iade reddi) bunu ayrıca belirt; satıcı puanına etkisini söyle.
4. Gönder, sonra doğrula:
   - Trendyol: `batchRequestId` ile `trendyol_get_batch_result`; içerik güncellemesinde ayrıca `trendyol_product_details` view=audits (onay/ret nedeni).
   - Hepsiburada: dönen id ile `hepsiburada_get_upload_status`.
5. Müşteri sorusuna cevap taslağını önce kullanıcıya göster; kullanıcı vermediyse fiyat/kargo süresi taahhüdü ekleme.

Araç "salt okunur" hatası verirse kullanıcıya kurulum sayfasında (`open_setup_page`) "Yazma izni" kutusunu işaretlemesi gerektiğini söyle. Kendin dolanmaya çalışma.

## 6. Ham istek araçları
`trendyol_request` ve `hepsiburada_request`, hazır aracı olmayan uç noktalar içindir. Kullanmadan önce yolu ve gövdeyi resmi belgeden doğrula:
- Trendyol: https://developers.trendyol.com (path `/integration` sonrasıdır; `{sellerId}` otomatik dolar)
- Hepsiburada: https://developers.hepsiburada.com (`{merchantId}` otomatik dolar)

## 7. Hatalar
- 401: anahtar hatalı veya yenilenmiş (Hepsiburada'da yeni servis anahtarı eskisini hemen geçersiz kılar).
- 403: Trendyol'da User-Agent/IP, Hepsiburada'da entegratör yetkisi sorunu.
- 426 UPGRADE_REQUIRED: Trendyol eski bir servisi kapatmış; pazaryeri-mcp güncellenmeli.
- 429: limit aşıldı, biraz bekleyip tekrar dene.
Hata mesajını kullanıcıya sade Türkçeyle aktar; anahtarları asla yazma.
