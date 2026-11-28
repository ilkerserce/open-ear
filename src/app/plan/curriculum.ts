import { VOICE_TRAINING_PROGRESS_ID } from '../progress/standalone-activities';

/**
 * Başlangıçtan ileriye doğru, elle hazırlanmış müfredat.
 *
 * YENİ BİR ALIŞTIRMA EKLEMEK İÇİN: aşağıdaki listeye, öğrenme sırasındaki
 * doğru yere bir satır ekle.
 * - Çerçeve alıştırması (ExerciseService'te kayıtlı): yalnızca `exerciseId`
 *   (alıştırmanın `id` değeri). Sayfa /exercise/<id> adresine gider.
 * - Ayrı bir sayfa (örneğin /akort gibi): `route` ve `title` ekle. `exerciseId`,
 *   o sayfanın ProgressService'e kaydettiği id olmalıdır (ilerleme sayacı buna bakar).
 * Uygulamada bulunmayan (ya da bu platformda kapalı) bir çerçeve alıştırması
 * sessizce atlanır; bunu `curriculum.spec.ts` gerçek ExerciseService'e karşı yakalar.
 *
 * Kullanıcı sırayla ilerler: bir adım "sağlam" olunca (bkz. UnlockRule) sıradaki
 * açılır. Araya yeni bir adım eklenirse, geçmiş olanlar için o adım "sıradaki konu"
 * olur; sonrası zaten geçilmiş sayıldığı için korunur.
 */

/**
 * Bir adımın "sağlam" sayılması için gereken koşul.
 * Doğruluk ayarları (örneğin kaç nota açık) göremez; bu yüzden dar ayarla
 * başlanan adımlarda koşul daha sıkıdır (STRICT_UNLOCK_RULE).
 */
export interface UnlockRule {
  /** Bakılan son gün sayısı (7 ya da 14). */
  windowDays: 7 | 14;
  /** Bu aralıkta en az bu kadar soru. */
  minQuestions: number;
  /** İlk denemede doğru oranı (0..1), en az. */
  minAccuracy: number;
  /** Bu aralıkta en az bu kadar farklı günde çalışılmış olmalı. */
  minPracticeDays: number;
}

/** Varsayılan: son 7 günde en az 40 soru ve en az %80 ilk deneme doğruluğu. */
export const DEFAULT_UNLOCK_RULE: UnlockRule = {
  windowDays: 7,
  minQuestions: 40,
  minAccuracy: 0.8,
  minPracticeDays: 1,
};

/**
 * Önerilen başlangıç ayarı dar olan adımlar için (örneğin yalnızca Do, Re, Mi):
 * 3 seçenekle %80'e ulaşmak kolaydır, bu yüzden son 14 günde en az 100 soru,
 * en az %85 doğruluk ve en az 3 ayrı günde çalışma istenir. Böylece adım birkaç
 * seansta "geçilmiş" olmaz; kullanıcı arada ayarlarını genişletmeye yönlendirilir.
 */
export const STRICT_UNLOCK_RULE: UnlockRule = {
  windowDays: 14,
  minQuestions: 100,
  minAccuracy: 0.85,
  minPracticeDays: 3,
};

/**
 * Ses Eğitimi isteğe bağlı bir yan adımdır (hiçbir adımı bekletmez). Her hedef nota bir
 * "soru"dur: "Gam" bir turda 5-15 nota (~3 sn/nota), "Aralık atlama" 8 nota, "Uzun nota"
 * ise ~20 saniyede yalnızca 1 nota sayar. 30 nota bu yüzden kısa gam turlarıyla bir
 * oturumda, yalnızca uzun notayla ~10 dakikada toplanır; 2 ayrı gün ve %70 doğru
 * (nota süresinin en az %70'i hedefte) istenir, yani tek bir şanslı oturum yetmez.
 */
export const VOICE_TRAINING_UNLOCK_RULE: UnlockRule = {
  windowDays: 7,
  minQuestions: 30,
  minAccuracy: 0.7,
  minPracticeDays: 2,
};

export interface CurriculumStep {
  /** `Exercise.id` (ya da ayrı sayfanın ProgressService id'si). */
  exerciseId: string;
  /** Bu çalışmanın ne öğrettiği; kısa, basit Türkçe (tek cümle). */
  why: string;
  /** Başlangıç için önerilen ayarlar; kısa, basit Türkçe, "rahatlayınca genişlet" ile biter. */
  hint?: string;
  /** Bir "soru"nun (egzersiz ekranındaki sayaçla aynı) ortalama süresi, saniye. */
  secondsPerQuestion: number;
  /** Açılma koşulu; verilmezse DEFAULT_UNLOCK_RULE. */
  unlock?: UnlockRule;
  /**
   * Ayrı bir sayfa için adres (örneğin '/soyle'). Verilmezse '/exercise/<exerciseId>'.
   * Verilirse alıştırma ExerciseService'te aranmaz, `title` zorunlu olur.
   */
  route?: string;
  /** `route` ile verilen ayrı sayfanın görünen adı. */
  title?: string;
  /**
   * İsteğe bağlı adım (örneğin mikrofon isteyen "Söyle" alıştırmaları): sonraki adımların
   * açılmasını ASLA engellemez; zorunlu adımlar onu atlayarak sırayla açılır. Kullanıcının
   * zorunlu ilerlemesi bu adımın yerine geldiğinde (önceki zorunlu adımların hepsi geçilince)
   * planlara isteğe bağlı bir yan bölüm olarak girer; hiçbir zaman ana konu olmaz ve
   * bitirilmese de günün antrenmanı tamamlanır.
   */
  optional?: boolean;
}

export const CURRICULUM: readonly CurriculumStep[] = [
  {
    exerciseId: 'noteInKey',
    why: 'Her şeyin temeli: bir notanın tonun içindeki yerini (Do, Re, Mi...) duymayı öğretir.',
    hint: "Do, Re, Mi ile başla; rahatlayınca ayarlardan Fa ve Sol'u da ekle.",
    secondsPerQuestion: 25,
    unlock: STRICT_UNLOCK_RULE,
  },
  {
    exerciseId: 'interval',
    why: 'İki nota arasındaki uzaklığı (aralığı) tanımayı öğretir.',
    hint: "Önce birkaç aralıkla başla (Büyük 3'lü, Tam 5'li, Oktav); rahatlayınca ayarlardan yenilerini ekle.",
    secondsPerQuestion: 25,
    unlock: STRICT_UNLOCK_RULE,
  },
  {
    exerciseId: 'chordInKey',
    why: 'Akorların şarkı içindeki görevini (I, IV, V...) tanımayı öğretir.',
    hint: 'Önce yalnızca I, IV ve V ile başla; rahatlayınca ayarlardan diğer akorları ekle.',
    secondsPerQuestion: 25,
    unlock: STRICT_UNLOCK_RULE,
  },
  {
    exerciseId: 'rhythm',
    why: 'Müzik yalnızca notalardan oluşmaz; ritmi duymak da en az o kadar önemli.',
    hint: 'İlk üç kalıpla başla; rahatlayınca ayarlardan yeni kalıplar ekle.',
    secondsPerQuestion: 9,
    unlock: STRICT_UNLOCK_RULE,
  },
  {
    exerciseId: 'singBack',
    why: 'Duyduğun notayı sesinle söylemeyi öğretir; kulağın ve sesin birlikte gelişir.',
    hint: "Kulaklık tak ve Zorluk'u Kolay bırak; rahatlayınca Orta'ya geç.",
    secondsPerQuestion: 12,
    // "Kolay" (±50 sent) dar seçenekli bir başlangıç gibi kolaydır
    unlock: STRICT_UNLOCK_RULE,
    // mikrofon ister: kullanmayanlar da müfredatta ilerleyebilsin
    optional: true,
  },
  {
    // Ayrı sayfa: her hedef nota bir "soru" (bkz. ses-egitimi.page.ts).
    exerciseId: VOICE_TRAINING_PROGRESS_ID,
    route: '/ses-egitimi',
    title: 'Ses Eğitimi',
    why: 'Duyduğun notayı sesinle doğru çıkarmayı öğretir; sesini canlı grafikte görürsün.',
    // gamda ~3 sn, atlamada ~5 sn, uzun notada ~20 sn (dinleme ve hazırlık dahil): ortalama ~10 sn
    secondsPerQuestion: 10,
    unlock: VOICE_TRAINING_UNLOCK_RULE,
    // mikrofon ister: kullanmayanlar da müfredatta ilerleyebilsin
    optional: true,
  },
  {
    exerciseId: 'chordTypeInKey',
    why: 'Bir akorun büyük (neşeli) mi küçük (hüzünlü) mü olduğunu duymayı öğretir.',
    secondsPerQuestion: 25,
  },
  {
    exerciseId: 'singDegree',
    why: 'Tonun içindeki dereceleri (Do, Re, Mi...) duymanın yanında sesinle bulmayı da öğretir.',
    hint: "Do, Re, Mi ile başla; rahatlayınca ayarlardan Fa ve Sol'u da ekle.",
    secondsPerQuestion: 15,
    unlock: STRICT_UNLOCK_RULE,
    optional: true,
  },
  {
    exerciseId: 'commonChordProgression',
    why: 'Pop şarkılarında sık geçen akor dizilerini tanımayı öğretir.',
    hint: 'Önce birkaç yaygın diziyle başla; rahatlayınca ayarlardan yenilerini ekle.',
    secondsPerQuestion: 35,
    unlock: STRICT_UNLOCK_RULE,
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

/** Adımın açılma koşulu. */
export function unlockRuleOf(step: CurriculumStep): UnlockRule {
  return step.unlock ?? DEFAULT_UNLOCK_RULE;
}

/** Bir adımın açılacağı adres: ayrı sayfa için `route`, yoksa /exercise/<id>. */
export function routeOf(step: Pick<CurriculumStep, 'exerciseId' | 'route'>): string {
  return step.route ?? `/exercise/${step.exerciseId}`;
}

/** Id'ye göre adres; müfredatta olmayan id için /exercise/<id>. */
export function routeForExercise(
  exerciseId: string,
  curriculum: readonly CurriculumStep[] = CURRICULUM,
): string {
  const step = curriculum.find((s) => s.exerciseId === exerciseId);
  return step ? routeOf(step) : `/exercise/${exerciseId}`;
}
