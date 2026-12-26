// Otomatik üretildi: destek sayfası sıkça sorulan sorular (TR)
export type FaqCategory = 'account' | 'billing' | 'binance' | 'trading' | 'security' | 'managed'
export type Faq = {id: string; category: FaqCategory; q: string; a: string}
export const FAQ_CATEGORIES: {id: 'all' | FaqCategory; label: string}[] = [
  {
    "id": "all",
    "label": "Tümü"
  },
  {
    "id": "account",
    "label": "Hesap ve giriş"
  },
  {
    "id": "billing",
    "label": "Abonelik ve ödeme"
  },
  {
    "id": "binance",
    "label": "Binance bağlantısı"
  },
  {
    "id": "trading",
    "label": "İşlem ve strateji"
  },
  {
    "id": "security",
    "label": "Güvenlik ve bildirim"
  },
  {
    "id": "managed",
    "label": "Kais Yönetsin"
  }
]

export const FAQS: Faq[] = [
  {
    "id": "f1",
    "category": "account",
    "q": "Şifremi unuttum, ne yapmalıyım?",
    "a": "Giriş ekranındaki “Parolamı unuttum” bağlantısına dokun ve e-posta adresini yaz. Sana bir sıfırlama bağlantısı gönderilir. Birkaç dakika içinde gelmezse spam klasörüne bak, yine yoksa destek ekibine yaz."
  },
  {
    "id": "f2",
    "category": "account",
    "q": "Doğrulama e-postası gelmedi.",
    "a": "Önce gereksiz (spam) klasörünü kontrol et ve birkaç dakika bekle. Doğrulama ekranındaki “Tekrar gönder” seçeneğiyle yeni e-posta isteyebilirsin. E-posta adresini doğru yazdığından da emin ol."
  },
  {
    "id": "f3",
    "category": "account",
    "q": "İki adımlı doğrulamayı nasıl açarım?",
    "a": "Ayarlar sayfasındaki güvenlik bölümünden iki adımlı doğrulamayı açabilirsin. Kurulum sırasında verilen yedek kodları güvenli bir yere kaydet. Telefonunu kaybedersen hesabına bu kodlarla girebilirsin."
  },
  {
    "id": "f4",
    "category": "account",
    "q": "Hesabımı nasıl kapatırım?",
    "a": "Ayarlar sayfasının en altındaki “Tehlikeli işlemler” bölümünden hesabını kapatabilir veya kalıcı olarak silebilirsin. Kapatınca girişin sonlanır ama kayıtların saklanır; silme geri alınamaz. Borsadaki emirlerin kendiliğinden kapanmaz, önce onları kontrol et."
  },
  {
    "id": "f5",
    "category": "billing",
    "q": "Ücretsiz deneme nasıl çalışır?",
    "a": "Yeni üyeler ödeme bilgisi vermeden 7 gün dener. Analiz, grafikler ve demo işlem açıktır; elle canlı işlemde günde en fazla 5 yeni pozisyon açabilirsin. Canlı otomatik işlem ve Kais sohbeti denemede yoktur. Süre bitince ücret alınmaz."
  },
  {
    "id": "f6",
    "category": "billing",
    "q": "Aboneliğimi nasıl iptal ederim?",
    "a": "Ödemeler kripto ile yapıldığı için otomatik ödeme veya bir sonraki ay kendiliğinden para çekme yoktur; iptal etmen gereken bir şey de yok. Üyeliğin bittiğinde devam etmek istersen yeniden ödeme yaparak üyeliğini uzatırsın, istemezsen hiçbir şey yapmana gerek kalmaz ve üyeliğin süre sonunda kendiliğinden biter. Yapılan ödemelerin iadesi yapılmaz."
  },
  {
    "id": "f8",
    "category": "billing",
    "q": "Ödemem başarısız oldu, ne yapmalıyım?",
    "a": "Destek sayfasındaki “Destek ekibine yaz” bölümünden bize ulaş. Ödeme bilgini ve yaşadığın sorunu yazman yeterli, ekibimiz en kısa sürede dönüş yapar."
  },
  {
    "id": "f21",
    "category": "billing",
    "q": "Smart Trade ile Master Trade farkı nedir?",
    "a": "SMART TRADE (30 gün, 39,90 USDT): işlemi kendin açarsın; analiz, Grid ve stop/hedef araçları dahildir. MASTER TRADE (30 gün, 119,90 USDT): bunlara ek olarak Kais otomatik stratejileri, Auto Trade ve yapay zekâ özellikleri açılır."
  },
  {
    "id": "f22",
    "category": "billing",
    "q": "Nasıl ödeme yaparım?",
    "a": "Menüden Abonelik sayfasını aç, planını seç ve kripto ile öde. Ödeme onaylanınca 30 günlük erişim açılır. Otomatik yenileme yoktur."
  },
  {
    "id": "f9",
    "category": "binance",
    "q": "Binance API anahtarımı nasıl bağlarım?",
    "a": "Master Trade içindeki Bağlantı sekmesinden bağlarsın. Binance’te yeni anahtar oluştururken Futures işlem iznini aç, para çekme iznini kesinlikle açma. IP kısıtlaması kullanacaksan Bağlantı ekranında gösterilen IP adreslerinin hepsini Binance’e ekle."
  },
  {
    "id": "f10",
    "category": "binance",
    "q": "Anahtarlarım güvende mi?",
    "a": "API anahtarların sunucuda şifreli olarak saklanır ve ekranda tekrar gösterilmez. Gizli anahtarını hiç kimseyle paylaşma. Destek ekibi senden asla şifre veya gizli anahtar istemez."
  },
  {
    "id": "f11",
    "category": "binance",
    "q": "Demo ile canlı işlem arasındaki fark nedir?",
    "a": "Demo, sanal bakiyeyle çalışır ve gerçek para kullanılmaz; ekranlar canlı ile aynıdır. Canlı işlem Binance hesabındaki gerçek parayla yapılır. Demo sonuçları canlıda aynı sonucu garanti etmez."
  },
  {
    "id": "f12",
    "category": "binance",
    "q": "Bağlantı kuramıyorum veya API hatası alıyorum.",
    "a": "Anahtarı ve gizli anahtarı eksiksiz kopyaladığını ve Futures izninin açık olduğunu kontrol et. “-2015” hatası çoğunlukla IP kısıtlamasından olur: Bağlantı ekranındaki IP adreslerinin hepsini Binance’teki anahtarına ekle. Sorun sürerse hata ekranının görüntüsünü destek ekibine gönder."
  },
  {
    "id": "f26",
    "category": "binance",
    "q": "Hangi borsaları bağlayabilirim?",
    "a": "Şu an Binance Futures destekleniyor. Coinbase çok yakında eklenecek."
  },
  {
    "id": "f13",
    "category": "trading",
    "q": "KAIS LONG nasıl çalışır?",
    "a": "KAIS LONG yalnız yükseliş (LONG) fırsatlarını arar. Güçlü bir sinyal gelince emri stop ve hedefiyle birlikte açar; günlük kayıp sınırı her zaman geçerlidir. Ayrıntılar için işlem ekranındaki KAIS LONG düğmesine dokun."
  },
  {
    "id": "f14",
    "category": "trading",
    "q": "Bot neden işlem açmıyor?",
    "a": "Bot yalnızca sinyal kuralları ve risk limitlerinin hepsi sağlandığında işlem açar. Piyasa yatay veya belirsizse, günlük zarar limitine ulaşıldıysa ya da veri eksikse beklemesi normaldir. Botun son kararını Master Trade içinde görebilirsin."
  },
  {
    "id": "f15",
    "category": "trading",
    "q": "Stop-loss nedir, nasıl çalışır?",
    "a": "Stop-loss, işlem açılırken belirlenen zarar sınırıdır. Fiyat bu seviyeye gelirse pozisyon kapanır ve zararın daha fazla büyümesi engellenir. Ani fiyat sıçramalarında kapanış fiyatı belirlenen seviyeden farklı olabilir."
  },
  {
    "id": "f16",
    "category": "trading",
    "q": "Risk sınırlarımı nereden ayarlarım?",
    "a": "Risk ayarları işlem ekranının içindedir: Master Trade veya Demo İşlem’de risk paketini ve günlük kayıp sınırını seçersin."
  },
  {
    "id": "f17",
    "category": "trading",
    "q": "Kazanç garantisi var mı?",
    "a": "Hayır. Kripto vadeli işlemler yüksek risk taşır ve kazanç garantisi verilmez. Geçmiş performans gelecekteki sonuçların göstergesi değildir. Yalnızca kaybetmeyi göze alabileceğin tutarla işlem yap."
  },
  {
    "id": "f23",
    "category": "trading",
    "q": "Telefonu kapatırsam bot çalışmaya devam eder mi?",
    "a": "Evet. Otomatik işlem sunucuda çalışır; telefonu kilitlemen veya sayfayı kapatman durdurmaz. Seçtiğin oturum süresi dolunca yeni işlem açılmaz, açık pozisyonların koruma emirleri devam eder."
  },
  {
    "id": "f24",
    "category": "trading",
    "q": "Botu nasıl durdururum, pozisyonu nasıl kapatırım?",
    "a": "İşlem ekranındaki Durdur düğmesi yeni işlem açılmasını durdurur; açık pozisyonların stop ve hedef emirleri yerinde kalır. Pozisyonu hemen kapatmak istersen Pozisyonlar sekmesinden kapat."
  },
  {
    "id": "f18",
    "category": "security",
    "q": "Bildirimler neden gelmiyor?",
    "a": "Ayarlar sayfasındaki Bildirimler bölümünden telefon bildirimini ve istediğin bildirim türlerini aç, izin sorulunca “İzin ver” de. iPhone’da önce siteyi Ana Ekrana eklemen ve oradan açman gerekir."
  },
  {
    "id": "f19",
    "category": "security",
    "q": "Destek ekibi şifremi veya gizli anahtarımı isteyebilir mi?",
    "a": "Hayır. KaisTrade ekibi senden hiçbir zaman şifre, gizli anahtar veya iki adımlı doğrulama kodu istemez. Böyle bir talep alırsan yanıt verme ve bize bildir."
  },
  {
    "id": "f20",
    "category": "security",
    "q": "Dili Türkçe veya İngilizce yapabilir miyim?",
    "a": "Evet. Ayarlar sayfasındaki Dil bölümünden Türkçe veya İngilizce seçebilirsin."
  },
  {
    "id": "f25",
    "category": "security",
    "q": "Uygulamayı telefonuma nasıl eklerim?",
    "a": "iPhone’da siteyi Safari ile aç, Paylaş düğmesine ve “Ana Ekrana Ekle”ye dokun. Android’de Chrome menüsünden “Ana ekrana ekle”yi seç."
  },
  {
    "id": "m1",
    "category": "managed",
    "q": "Kais Yönetsin nedir?",
    "a": "Kendi Binance Futures hesabını bağlarsın, şartlarını belirlersin ve sözleşmeyi onaylarsın. Kais ekibi senin hesabında işlem açıp kapatır. Para her zaman senin hesabında kalır."
  },
  {
    "id": "m2",
    "category": "managed",
    "q": "Param nerede duruyor, ekip parama ulaşabilir mi?",
    "a": "Para Binance hesabında durur. Bağladığın anahtarda para çekme izni kapalı olmak zorundadır; sistem her erişimde bunu yeniden kontrol eder. Ekip parayı çekemez veya başka hesaba gönderemez."
  },
  {
    "id": "m3",
    "category": "managed",
    "q": "Zarar edersem ne olur?",
    "a": "Zarar olabilir ve bunu garanti edemeyiz. Günlük ve aylık kayıp limitlerini sen belirlersin; limit dolunca ekip o gün veya ay yeni işlem açmaz. Limitten fazla kayıp için hiçbir söz verilmez."
  },
  {
    "id": "m4",
    "category": "managed",
    "q": "Günde ne kadar kazanç beklemeliyim?",
    "a": "Kazanç sözü yoktur. Günlük hedef yalnızca bir üst sınırdır: 100 USDT için en çok 4 USDT, tutar büyüdükçe aynı oran. Çok yüksek hedefler sistem tarafından reddedilir."
  },
  {
    "id": "m5",
    "category": "managed",
    "q": "Hesabımda neden emanet tutarımdan fazla para olmamalı?",
    "a": "Kayıp anında hesabına fazladan para girmesin diye. Hesabın emanet tutarının en çok %20 fazlasında olmalı. Fazlası varsa ekip yeni işlem açmaz; fazlasını çekebilirsin."
  },
  {
    "id": "m6",
    "category": "managed",
    "q": "Ekibi nasıl durdururum?",
    "a": "\"Hesabım\" sekmesindeki \"Ekibi şimdi durdur\" düğmesine bas. Onayın geri çekilir ve ekip yeni işlem açamaz. İstersen Binance'ten anahtarı da silebilirsin. Açık pozisyonları kendin kapatmalısın."
  },
  {
    "id": "m7",
    "category": "managed",
    "q": "Ekip hesabımda ne zaman işlem açtı, nereden görürüm?",
    "a": "\"Hesabım\" sekmesindeki \"Hesabın şu an\" kartı anlık durumu, erişim kaydı ise ekibin yaptıklarını gösterir. Günlük sonuçlarını \"Takvim\" sekmesinde görürsün. İşlem açıldığında ve kapandığında e-posta da alırsın."
  },
  {
    "id": "m8",
    "category": "managed",
    "q": "Ücret nedir?",
    "a": "Ücret, ekibe emanet ettiğin tutarın %12'si kadar sabit bir aylık tutardır (örnek: 100 USDT için 12 USDT). Kâr da zarar da olsa ödenir; kazancından pay alınmaz. Ödemeyi \"Hesabım\" sekmesinden kripto ile yaparsın. Her dönem 30 gündür ve kendiliğinden yenilenmez."
  },
  {
    "id": "m9",
    "category": "managed",
    "q": "Raporumu nereden alırım?",
    "a": "\"Belgeler\" sekmesinden istediğin ayın raporunu CSV olarak, onayladığın sözleşmenin kopyasını da indirebilirsin."
  },
  {
    "id": "m10",
    "category": "managed",
    "q": "Şartlarımı değiştirirsem ne olur?",
    "a": "Şartlar değişirse sözleşmeyi yeniden onaylaman gerekir. Onay verene kadar ekip yeni işlem açmaz."
  },
  {
    "id": "m11",
    "category": "managed",
    "q": "Binance anahtarı nasıl açılır?",
    "a": "Binance'te Hesap > API Yönetimi bölümünden yeni anahtar oluştur, yalnızca Futures iznini aç ve para çekme iznini kapalı bırak. Sonra anahtarı Master Trade > Bağlantı bölümüne gir. Para çekme izni açıksa sistem anahtarı kabul etmez."
  },
  {
    "id": "m12",
    "category": "managed",
    "q": "Hesabımda başka bir işlem açık, ekip yine de işlem açar mı?",
    "a": "Aynı coinde senin açık pozisyonun varsa ekip o coinde yeni işlem açmaz. Hesabın hedge (çift yönlü) modundaysa da işlem açılmaz; tek yönlü moda geçmen gerekir."
  }
]
