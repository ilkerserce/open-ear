import { InjectionToken } from '@angular/core';
import { OneOrMany } from '../shared/ts-utility';

export const RELEASE_NOTES_TOKEN: InjectionToken<ReleaseNotes> =
  new InjectionToken('Release Notes');

export type ReleaseNotes = {
  version: string;
  notes: OneOrMany<string>;
}[];

export const releaseNotes: ReleaseNotes = [
  {
    version: '1.1.3',
    notes: 'Kadans, tempo ayarından bağımsız olarak her zaman 120 BPM ile çalınır',
  },
  {
    version: '1.1.3',
    notes:
      '"Dizi Dereceleri" alıştırmasında birden fazla nota desteği (alıştırma ayarlarındaki "Nota sayısı" seçeneğinden ayarlanabilir)',
  },
  {
    version: '1.1.3',
    notes:
      'Tonal alıştırmalarda (Dizi Dereceleri ve Akor Fonksiyonları) çözülmeyi kapatma seçeneği eklendi',
  },
  {
    version: '1.1.4',
    notes: 'Cevapladıktan hemen sonra sonraki soruya geçme seçeneği eklendi',
  },
  {
    version: '1.1.5',
    notes:
      '"Yaygın Akor Dizileri" alıştırması eklendi. En popüler ve en sık kullanılan akor dizilerini tanımak için bunu dene.',
  },
  {
    version: '1.1.6',
    notes: 'Doğru cevapların düzgün vurgulanmadığı hata giderildi',
  },
  {
    version: '1.2.1',
    notes:
      '"Dizi Dereceleri" alıştırmasında minör mod desteği. Şimdilik ilgili notaları ve kadans türünü elle seçmen gerekiyor.',
  },
  {
    version: '1.2.2',
    notes:
      'Yeni "Akorlarla Dizi Dereceleri" alıştırması. Aynı derecelerin farklı akorların üzerinde nasıl duyulduğunu ezberlemek için bununla çalış.',
  },
  {
    version: '1.2.3',
    notes:
      'Doğru cevabı verdikten sonra diğer cevaplara dokunarak nasıl duyulduklarını dinleyebilirsin',
  },
  {
    version: '1.2.4',
    notes:
      'Dahil edilen cevapların ayarları artık alıştırma ekranındaki cevaplarla uyumlu, daha kullanışlı bir düzende',
  },
  {
    version: '1.2.5',
    notes:
      '"Akor Fonksiyonları" alıştırmasında tüm modlar ve diyatonik olmayan akorlar destekleniyor. Şimdilik çalışmak istediğin dizi için ilgili akorları ve kadans türünü elle seçmen gerekiyor.',
  },
  {
    version: '1.2.6',
    notes: `<b>OpenEar artık bağış kabul ediyor!</b> Bağış yapmak için <a href="https://www.paypal.com/donate/?hosted_button_id=2WH25GBMCJTJS">buraya tıkla</a>. Her miktar için teşekkürler!`,
  },
  {
    version: '1.2.7',
    notes: `"Gerçek Şarkılarda Akor Dizileri" alıştırmasıyla YouTube'dan gerçek şarkılar dinleyip akor dizilerini bulmaya çalışabilirsin.`,
  },
  {
    version: '1.2.7',
    notes: `"İlk hatada cevabı göster" seçeneği: Açıkken ilk hatadan sonra doğru cevap gösterilir, yani doğru cevabı bulmak için "ikinci bir şansın" olmaz.`,
  },
  {
    version: '1.2.9',
    notes:
      '"Gerçek Şarkılarda Akor Dizileri" alıştırmasında performans iyileştirmesi (yalnızca Android)',
  },
  {
    version: '1.2.10',
    notes: '"Dizi Dereceleri" alıştırmasında ses genişliği seçilebiliyor.',
  },
  {
    version: '1.2.11',
    notes: 'İstatistikleri sıfırlama seçeneği eklendi',
  },
  {
    version: '1.2.12',
    notes:
      '"Dizi Dereceleri" alıştırmasında hareketli do (Movable-Do) yerine sayısal gösterim kullanılıyor',
  },
  {
    version: '1.2.14',
    notes: 'Daha fazla akor derecesi seçeneği eklendi',
  },
  {
    version: '1.3.1',
    notes:
      '"Akorlarla Dizi Dereceleri" için bas sesi modu: Farklı bas notalarının farklı akorların altında nasıl duyulduğunu öğrenmek için kullan (aslında çevrimler ya da ilginç geciktirmeler oluşturur).',
  },
  {
    version: '1.3.1',
    notes:
      '"Gerçek Şarkılarda Akor Dizileri" alıştırmasında akor seçimi yapılabiliyor (yalnızca Android).',
  },
  {
    version: '1.4.1',
    notes:
      '"Yaygın Akor Dizileri" alıştırmasına "İlgili majörün toniğine göre analiz et" seçeneği eklendi. Akor dizisinin "gerçek" modu ne olursa olsun Romen rakamlarını ilgili (relatif) majöre göre analiz etmek için bunu kullan.',
  },
  {
    version: '1.4.5',
    notes:
      '"Soruyu otomatik cevapla": Bunu "Çözülmeyi çal" ve "Sonraki soruyu otomatik çal" seçenekleriyle birlikte kullanarak soruların ve çözülmelerin art arda çalındığı bir "dinleme modu" oluşturabilir, müzikal hafızanı geliştirebilirsin.',
  },
  {
    version: '1.5.1',
    notes:
      '"Akor Türleri" alıştırmasına yeni akorlar eklendi (şu anda 18 akor türü destekleniyor)',
  },
  {
    version: '1.5.6',
    notes:
      'Tonu her X soruda bir rastgele değiştirme seçeneği eklendi. Tona dayalı tüm alıştırmalarda geçerlidir.',
  },
  {
    version: '1.5.7',
    notes:
      '"Üç Sesli Akor Çevrimleri" alıştırmasında arpej yönü seçilebiliyor',
  },
  {
    version: '1.5.8',
    notes: '"Dizi Dereceleri" alıştırmasında aynı anda birden fazla ses desteği',
  },
  {
    version: '1.5.10',
    notes: 'İlgili minör kadansı',
  },
  {
    version: '1.5.11',
    notes: 'Tonal alıştırmalarda tonik için sabit ses (drone) desteği',
  },
  {
    version: '1.5.12',
    notes:
      '"Aralıklar" alıştırmasında armonik aralık desteği. Alıştırmanın ayarlarından melodik ve armonik arasında geçiş yapabilirsin.',
  },
  {
    version: '1.5.14',
    notes: 'Tüm alıştırmalarda daha fazla enstrüman sesi',
  },
  {
    version: '1.6.0',
    notes:
      '"Akor Fonksiyonları" alıştırmasında birden fazla akor türü. Daha fazla seçenek görmek için ayarlarda bir akora basılı tut.',
  },
  {
    version: '1.6.0',
    notes:
      'Gerçek şarkılardaki akor dizilerini ilgili (relatif) majöre göre analiz etme desteği, varsayılan olarak açık (şimdilik yalnızca Android).',
  },
  {
    version: '1.6.1',
    notes: `"Akorlarla Dizi Dereceleri" alıştırmasını 7'li akorlarla çalış`,
  },
  {
    version: '1.8.0',
    notes:
      '"Akor Fonksiyonları" alıştırmasında akor çevrimleri (slash akorlar) desteği. Bu uygulamadaki özel gösterime dikkat: C majörde "I/3", C/E anlamına gelir (klasik analizdeki I6 ile aynı); C majörde I6 ise C6 anlamına gelir (klasik analizdeki I65 ile aynı). Ayrıntılar için alıştırma açıklamasına bak. Kullanmak için ayarlarda bir akor seçeneğine basılı tut, ardından çevrim seçeneklerini görmek için genişletme seçeneklerinden birine basılı tut.',
  },
  {
    version: '1.8.1',
    notes:
      '"Gerçek Şarkılarda Akor Dizileri" alıştırmasında Miksolidya akor dizileri artık varsayılan olarak Miksolidya toniğine göre analiz ediliyor. İstersen her modun ilgili (relatif) majöre göre analiz edilmesini sağlayabilirsin.',
  },
  {
    version: '1.8.4',
    notes:
      '"Akor Fonksiyonları" alıştırmasındaki akor dizileri, diyatonik olmayan notalar veya çevrimler kullanıldığında akorları anlamlı bir müzikal bağlama yerleştirmeye çalışır.',
  },
  {
    version: '1.9.0',
    notes:
      '"Gerçek Şarkılarda Akor Dizileri" alıştırmasında (yalnızca Android) "Genişletmeleri sadeleştir" seçeneği artık kullanılabilir (varsayılan olarak açık).',
  },
  {
    version: '1.9.0',
    notes:
      'Akor dizisi alıştırmasındaki iç içe cevaplar büyük ölçüde değişti. İç cevapları seçmek için ana cevaba basılı tut ve parmağını istediğin cevaba doğru kaydır.',
  },
  {
    version: '1.9.1',
    notes: '(iOS) Üst üste binen düğmeler düzeltildi',
  },
  {
    version: '1.9.1',
    notes: '(Android) "Gerçek Şarkılarda Akor Dizileri" alıştırmasında dominant #5 akorları sadeleştirildi',
  },
  {
    version: '1.9.2',
    notes:
      '"Gerçek Şarkılarda Akor Dizileri" (yalnızca Android) artık varsayılan olarak armonik açıdan eşdeğer akorları kabul ediyor (ör. V7 = V). Bu, önceki "Genişletmeleri sadeleştir" ayarının yerini alıyor.',
  },
  {
    version: '1.10.0',
    notes:
      'OpenEar artık kulak eğitimi araştırmaları için anonim veri topluyor. Ayrıntılar: https://github.com/ShacharHarshuv/open-ear/blob/master/PRIVACY_POLICY.md',
  },
  {
    version: '1.11.0',
    notes:
      '"Dizi Dereceleri" alıştırmasında melodik aralıklar seçilebiliyor. Bu ayar için nota sayısı en az 2 olmalı.',
  },
  {
    version: '1.11.0',
    notes:
      '"Dizi Dereceleri" alıştırmasında rastgele ritim seçeneği. Bu ayar için nota sayısı en az 2 olmalı.',
  },
  {
    version: '1.12.0',
    notes:
      '"Yaygın Akor Dizileri" ve "Gerçek Şarkılarda Akor Dizileri" (ikincisi yalnızca Android) alıştırmalarında "Modal analiz" seçenekleri. Bu, önceki "Analiz yöntemi" ayarlarının yerini alıyor.',
  },
  {
    version: '1.12.1',
    notes:
      'Cevapladıktan sonra dokunulduğunda çalınan akorların yanlış tonda çalınması hatası giderildi',
  },
];
