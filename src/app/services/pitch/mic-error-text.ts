import { MicErrorKind } from './pitch-detection.service';

export interface MicErrorText {
  title: string;
  body: string[];
}

export interface MicErrorTextOptions {
  /** Why the microphone is needed, e.g. "Akort aleti sesi duyabilmek için mikrofona ihtiyaç duyar." */
  purpose: string;
  /** How to start again, with its case ending, e.g. "Başlat'a" or '"Mikrofonu aç" düğmesine'. */
  tapStart: string;
}

/** Turkish help for every microphone problem (shared by Akort and the "Söyle" exercises). */
export function getMicErrorText(
  kind: MicErrorKind,
  { purpose, tapStart }: MicErrorTextOptions,
): MicErrorText {
  switch (kind) {
    case 'denied':
      return {
        title: 'Mikrofon izni verilmedi',
        body: [
          `${purpose} Ses kaydedilmez ve hiçbir yere gönderilmez.`,
          'İzni tarayıcının site ayarlarından verebilirsin: adres çubuğundaki kilit ya da ayar simgesine dokun, Mikrofon için "İzin ver"i seç ve sayfayı yenile.',
          'iPhone\'da: Ayarlar > Safari > Mikrofon bölümünden "Sor" ya da "İzin Ver"i seç, sonra sayfayı yenile.',
        ],
      };
    case 'unsupported':
      return {
        title: 'Bu tarayıcı mikrofonu desteklemiyor',
        body: [
          "Telefonunda Chrome'un ya da Safari'nin güncel sürümüyle açmayı dene.",
        ],
      };
    case 'insecure':
      return {
        title: 'Mikrofon bu adreste kullanılamıyor',
        body: [
          'Tarayıcılar mikrofonu yalnızca güvenli (https:// ile başlayan) adreslerde açar. Uygulamayı https:// ile başlayan adresinden aç.',
        ],
      };
    case 'no-device':
      return {
        title: 'Mikrofon bulunamadı',
        body: [
          'Cihazında çalışan bir mikrofon olduğundan emin ol ve tekrar dene.',
        ],
      };
    case 'busy':
      return {
        title: 'Mikrofon açılamadı',
        body: [
          'Başka bir uygulama (örneğin bir arama ya da ses kaydı) mikrofonu kullanıyor olabilir. Onu kapatıp tekrar dene.',
        ],
      };
    case 'audio-blocked':
      return {
        title: 'Ses sistemi başlatılamadı',
        body: [
          `${tapStart} tekrar dokun. Bir arama sürüyorsa ya da başka bir uygulama sesi kullanıyorsa önce onu kapat.`,
        ],
      };
    case 'interrupted':
      return {
        title: 'Dinleme durdu',
        body: [
          `Uygulamadan çıkıldığı ya da ses kesildiği için mikrofon kapatıldı. Devam etmek için ${tapStart} dokun.`,
        ],
      };
    case 'disconnected':
      return {
        title: 'Mikrofon bağlantısı kesildi',
        body: [
          `Mikrofon artık kullanılamıyor (örneğin kulaklık çıkarıldı). ${tapStart} tekrar dokun.`,
        ],
      };
    case 'unknown':
    default:
      return {
        title: 'Mikrofon açılamadı',
        body: ['Sayfayı yenileyip tekrar dene.'],
      };
  }
}
