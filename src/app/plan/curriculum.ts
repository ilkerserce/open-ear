/**
 * Başlangıçtan ileriye doğru, elle hazırlanmış müfredat.
 *
 * YENİ BİR ALIŞTIRMA EKLEMEK İÇİN: aşağıdaki listeye, öğrenme sırasındaki
 * doğru yere bir satır ekle. Başka hiçbir yeri değiştirmen gerekmez:
 * - `exerciseId`, `ExerciseService` içindeki alıştırmanın `id` değeri olmalı.
 *   Uygulamada bulunmayan (ya da bu platformda kapalı) bir id sessizce atlanır.
 * - Kullanıcı sırayla ilerler: bir adım "sağlam" olunca (bkz. UNLOCK_* sabitleri)
 *   sıradaki açılır. Araya yeni bir adım eklenirse, geçmiş olanlar için o adım
 *   "sıradaki konu" olur; sonrası zaten geçilmiş sayıldığı için korunur.
 */
export interface CurriculumStep {
  /** `Exercise.id` */
  exerciseId: string;
  /** Bu çalışmanın ne öğrettiği; kısa, basit Türkçe (tek cümle). */
  why: string;
  /** Başlangıç için önerilen ayarlar; kısa ve basit Türkçe. Ayarlar otomatik değiştirilmez. */
  hint?: string;
  /** Bir "soru"nun (egzersiz ekranındaki sayaçla aynı) ortalama süresi, saniye. */
  secondsPerQuestion: number;
}

export const CURRICULUM: readonly CurriculumStep[] = [
  {
    exerciseId: 'noteInKey',
    why: 'Her şeyin temeli: bir notanın tonun içindeki yerini (Do, Re, Mi...) duymayı öğretir.',
    hint: 'Başlangıç için ayarlarda yalnızca Do, Re, Mi açık kalsın.',
    secondsPerQuestion: 25,
  },
  {
    exerciseId: 'interval',
    why: 'İki nota arasındaki uzaklığı (aralığı) tanımayı öğretir.',
    hint: "Ayarlarda önce birkaç aralık bırak (örneğin Büyük 3'lü, Tam 5'li, Oktav).",
    secondsPerQuestion: 25,
  },
  {
    exerciseId: 'chordInKey',
    why: 'Akorların şarkı içindeki görevini (I, IV, V...) tanımayı öğretir.',
    hint: 'Ayarlarda önce yalnızca I, IV ve V akorlarını bırak.',
    secondsPerQuestion: 25,
  },
  {
    exerciseId: 'rhythm',
    why: 'Müzik yalnızca notalardan oluşmaz; ritmi duymak da en az o kadar önemli.',
    hint: 'Başlangıçta ilk üç kalıp yeterli; hızlı gelirse ayarlarda yavaşlat.',
    secondsPerQuestion: 9,
  },
  {
    exerciseId: 'chordTypeInKey',
    why: 'Bir akorun büyük (neşeli) mi küçük (hüzünlü) mü olduğunu duymayı öğretir.',
    secondsPerQuestion: 25,
  },
  {
    exerciseId: 'commonChordProgression',
    why: 'Pop şarkılarında sık geçen akor dizilerini tanımayı öğretir.',
    hint: 'Ayarlarda önce birkaç yaygın diziyi seç.',
    secondsPerQuestion: 35,
  },
  {
    exerciseId: 'notesWithChords',
    why: 'Akorların üstündeki melodi notalarını tanımayı öğretir.',
    secondsPerQuestion: 30,
  },
  {
    exerciseId: 'triadInversions',
    why: 'Üç sesli bir akorun hangi sırayla dizildiğini (çevrimini) duymayı öğretir.',
    secondsPerQuestion: 30,
  },
  // "Gerçek Şarkılarda Akor Dizileri" bilerek yok: YouTube'a bağlanır, bu uygulama
  // ise hiçbir dış bağlantı kurmama sözü verir. İstenirse buraya eklenebilir.
];

/** Müfredatta tanımsız bir alıştırma için varsayılan soru süresi (saniye). */
export const DEFAULT_SECONDS_PER_QUESTION = 25;
