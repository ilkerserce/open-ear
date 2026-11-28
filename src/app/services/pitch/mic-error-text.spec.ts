import { MicErrorText, getMicErrorText } from './mic-error-text';
import { MicErrorKind } from './pitch-detection.service';

/** The Akort page's texts as they were before they were shared with the "Söyle" exercises. */
const AKORT_TEXT_BEFORE_SHARING: Record<MicErrorKind, MicErrorText> = {
  denied: {
    title: 'Mikrofon izni verilmedi',
    body: [
      'Akort aleti sesi duyabilmek için mikrofona ihtiyaç duyar. Ses kaydedilmez ve hiçbir yere gönderilmez.',
      'İzni tarayıcının site ayarlarından verebilirsin: adres çubuğundaki kilit ya da ayar simgesine dokun, Mikrofon için "İzin ver"i seç ve sayfayı yenile.',
      'iPhone\'da: Ayarlar > Safari > Mikrofon bölümünden "Sor" ya da "İzin Ver"i seç, sonra sayfayı yenile.',
    ],
  },
  unsupported: {
    title: 'Bu tarayıcı mikrofonu desteklemiyor',
    body: [
      "Telefonunda Chrome'un ya da Safari'nin güncel sürümüyle açmayı dene.",
    ],
  },
  insecure: {
    title: 'Mikrofon bu adreste kullanılamıyor',
    body: [
      'Tarayıcılar mikrofonu yalnızca güvenli (https:// ile başlayan) adreslerde açar. Uygulamayı https:// ile başlayan adresinden aç.',
    ],
  },
  'no-device': {
    title: 'Mikrofon bulunamadı',
    body: ['Cihazında çalışan bir mikrofon olduğundan emin ol ve tekrar dene.'],
  },
  busy: {
    title: 'Mikrofon açılamadı',
    body: [
      'Başka bir uygulama (örneğin bir arama ya da ses kaydı) mikrofonu kullanıyor olabilir. Onu kapatıp tekrar dene.',
    ],
  },
  'audio-blocked': {
    title: 'Ses sistemi başlatılamadı',
    body: [
      "Başlat'a tekrar dokun. Bir arama sürüyorsa ya da başka bir uygulama sesi kullanıyorsa önce onu kapat.",
    ],
  },
  interrupted: {
    title: 'Dinleme durdu',
    body: [
      "Uygulamadan çıkıldığı ya da ses kesildiği için mikrofon kapatıldı. Devam etmek için Başlat'a dokun.",
    ],
  },
  disconnected: {
    title: 'Mikrofon bağlantısı kesildi',
    body: [
      "Mikrofon artık kullanılamıyor (örneğin kulaklık çıkarıldı). Başlat'a tekrar dokun.",
    ],
  },
  unknown: {
    title: 'Mikrofon açılamadı',
    body: ['Sayfayı yenileyip tekrar dene.'],
  },
};

describe('getMicErrorText', () => {
  const kinds = Object.keys(AKORT_TEXT_BEFORE_SHARING) as MicErrorKind[];

  it('gives the Akort page exactly the texts it had before', () => {
    for (const kind of kinds) {
      expect(
        getMicErrorText(kind, {
          purpose: 'Akort aleti sesi duyabilmek için mikrofona ihtiyaç duyar.',
          tapStart: "Başlat'a",
        }),
      )
        .withContext(kind)
        .toEqual(AKORT_TEXT_BEFORE_SHARING[kind]);
    }
  });

  it('fits another page by naming its purpose and start button', () => {
    const options = {
      purpose:
        'Uygulama söylediğin sesi duyabilmek için mikrofona ihtiyaç duyar.',
      tapStart: '"Mikrofonu aç" düğmesine',
    };
    expect(getMicErrorText('denied', options).body[0]).toBe(
      'Uygulama söylediğin sesi duyabilmek için mikrofona ihtiyaç duyar. Ses kaydedilmez ve hiçbir yere gönderilmez.',
    );
    expect(getMicErrorText('interrupted', options).body[0]).toContain(
      'Devam etmek için "Mikrofonu aç" düğmesine dokun.',
    );
    for (const kind of kinds) {
      const text = getMicErrorText(kind, options);
      expect(text.body.join(' ')).not.toContain('Akort');
      expect(text.body.join(' ')).not.toContain('Başlat');
    }
  });
});
