---
name: pazaryeri
description: Trendyol ve Hepsiburada mağaza işleri — sipariş, iade, müşteri soruları, ürün, fiyat/stok güncelleme, cari ekstre. Kullanıcı bir firmanın Trendyol/Hepsiburada siparişlerini, stoklarını, fiyatlarını, sorularını sorduğunda veya güncellemek istediğinde kullan. pazaryeri-mcp araçlarını gerektirir.
---

# Pazaryeri (Trendyol + Hepsiburada)

Bu skill, `pazaryeri-mcp` sunucusunun araçlarıyla (`list_stores`, `trendyol_*`, `hepsiburada_*`) çalışır. Araçlar yoksa kullanıcıya pazaryeri-mcp eklentisinin kurulu ve açık olması gerektiğini söyle. API anahtarı isteme: anahtarlar kullanıcının bilgisayarındaki stores.json dosyasında durur.

## 1. Önce mağazayı bul
- Her işin başında `list_stores` çağır. Kullanıcı firma adını söylediğinde (ör. "1Etiket Trendyol") `firma` ve `platform` alanlarından doğru `id`'yi seç.
- Firmanın hem Trendyol hem Hepsiburada mağazası varsa ve kullanıcı platform belirtmediyse, okuma işlerinde ikisine de bak; yazma işlerinde hangisi olduğunu sor.
- Mağaza listede yoksa uydurma: stores.json'a eklenmesi gerektiğini söyle.

## 2. Okuma işleri (onaysız yapılır)
| İstek | Araç |
|---|---|
| Yeni / bekleyen Trendyol siparişleri | `trendyol_list_orders` status=Created (veya Picking) |
| Kargoya verilenler / teslim edilenler | `trendyol_list_orders` status=Shipped / Delivered |
| Trendyol iadeleri | `trendyol_list_claims` |
| Cevap bekleyen sorular | `trendyol_list_questions` status=WAITING_FOR_ANSWER |
| Ürün, stok, fiyat kontrolü | `trendyol_list_products` (barcode / stockCode ile) |
| Hakediş, cari hareketler | `trendyol_settlements` (en fazla 15 gün) |
| Hepsiburada paketlenecek siparişler | `hepsiburada_list_orders` |
| Hepsiburada sipariş detayı | `hepsiburada_get_order` |
| Hepsiburada paketler / kargo barkodu | `hepsiburada_list_packages` |
| Hepsiburada listing fiyat/stok | `hepsiburada_list_listings` |

- Tarihleri `2026-12-01` biçiminde ver; Türkiye saatiyle yorumlanır. Trendyol sipariş sorgusu en fazla 2 haftalık aralık kabul eder: daha uzun dönemi 14 günlük parçalara böl.
- Sonuçları ham JSON olarak değil, özet tabloyla ver: sipariş no, tarih, müşteri adı (yalnızca ad-soyad), ürün, adet, tutar, durum. Adres ve telefon gibi kişisel bilgileri kullanıcı istemedikçe tekrar yazma.
- Sayfalı sonuçlarda `totalElements` / `totalPages` değerine bak; hepsi istendiyse sonraki sayfaları da çek.

## 3. Yazma işleri (her seferinde onay al)
Fiyat/stok güncelleme, paket durumu değiştirme, soru cevaplama ve `*_request` ile GET dışı istekler mağazanın gerçek verisini değiştirir.

1. Yapılacak değişikliği tablo olarak göster: mağaza, barkod/SKU, eski değer → yeni değer. Eski değeri önce okuma aracıyla çek.
2. Açık onay al ("evet, güncelle"). Onay olmadan yazma aracını çağırma. Toplu indirimlerde (%X) hesaplanan yeni fiyatları tek tek göster.
3. Gönder, ardından sonucu mutlaka doğrula:
   - Trendyol: dönen `batchRequestId` ile `trendyol_get_batch_result` (status COMPLETED olana kadar birkaç saniye arayla tekrar). Hatalı kalemleri `failureReasons` ile raporla.
   - Hepsiburada: dönen id ile `hepsiburada_get_upload_status` (kind=price/stock).
4. Müşteri sorusuna cevap yazarken taslağı önce kullanıcıya göster; firmanın tonuna uy, fiyat/kargo süresi gibi taahhütleri kullanıcı vermediyse ekleme.

Araç "salt okunur" hatası verirse kullanıcıya stores.json'da o mağazaya `"allowWrite": true` eklemesi gerektiğini söyle. Kendin dolanmaya çalışma.

## 4. Ham istek araçları
`trendyol_request` ve `hepsiburada_request`, hazır aracı olmayan uç noktalar içindir (ör. Hepsiburada paket oluşturma, kargo bildirimi, iptal, fatura linki, iade, Satıcıya Sor; Trendyol ürün oluşturma, webhook). Kullanmadan önce uç noktanın yolunu ve gövdesini resmi dokümandan doğrula:
- Trendyol: https://developers.trendyol.com (path, `/integration` sonrasıdır; `{sellerId}` otomatik dolar)
- Hepsiburada: https://developers.hepsiburada.com (service: listing / oms / mpop / asktoseller; `{merchantId}` otomatik dolar)

## 5. Hatalar
- 401: anahtar hatalı veya yenilenmiş (Hepsiburada'da yeni servis anahtarı eskisini hemen geçersiz kılar).
- 403: Trendyol'da User-Agent/IP, Hepsiburada'da entegratör yetkisi (User-Agent = geliştirici kullanıcı adı) sorunu.
- 429: limit aşıldı, biraz bekleyip tekrar dene.
Hata mesajını kullanıcıya sade Türkçeyle aktar; anahtarları asla yazma.
