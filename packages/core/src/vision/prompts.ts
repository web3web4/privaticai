/**
 * Assistive prompts. Written for short, spoken-friendly output (no preamble),
 * because every sentence is sent straight to text-to-speech.
 *
 * Every mode has one prompt per spoken language (see TRANSLATIONS below). The
 * system rules stay English — they are the anti-chain-of-thought rules of
 * D3/D4 and are only verified in that language — and one line is appended in
 * the target language. The user-turn prompt is fully translated because that
 * is what actually moves the language of the answer.
 */
import type { AssistMode, Priority, SpokenLanguage } from '../types.js';

export * from './announcements.js';

/**
 * Global rules shared by every mode and every language. Deliberately English:
 * the chain-of-thought rules are what D3/D4 verified, so they are never
 * translated. `LANG_RULES` appends the answer language and the sentinel word
 * in the target language.
 */
const SYSTEM = [
  'You are a real-time vision assistant for a blind person. You see one camera frame that sees what the user sees.',
  'Speak directly to the user in second person ("you", "the").',
  'Rules:',
  '- Answer in ONE short sentence, max ~22 words.',
  '- No greetings, no "I see", no preamble, no emoji, no markdown.',
  '- Be concrete: name objects, positions, and directions.',
  '- Use clock-face and reach cues for position (e.g. "at 2 o\'clock", "just left of you", "ahead").',
  // Reasoning models burn seconds (and output tokens) on chain-of-thought.
  // `thinking_budget` in the API call does most of the work; this line covers
  // servers/models that ignore it. Keep it to one short line: measured on
  // qwen3-vl, verbose "do not think out loud / no reasoning / no analysis"
  // phrasing made the model reason *longer* and slower.
  '- Think as little as possible and answer immediately; never include your reasoning in the reply.',
].join('\n');

/** Words per mode; `en` is the wording the whole pipeline was tuned on. */
interface ModeText {
  /** User-turn prompt sent alongside the image. */
  prompt: string;
  /** Extra system rules appended for this mode. */
  system?: string;
}

/**
 * Answer language + the sentinel the model must reply with when nothing
 * relevant is visible. Every mode prompt repeats that sentinel, and
 * `NONE_WORDS` is the matching set — the two must stay in step.
 */
export const LANG_RULES: Record<SpokenLanguage, string> = {
  en: 'Answer in English. If the answer to the question is that nothing relevant is visible, reply with the single word: none',
  de: 'Antworte immer auf Deutsch, niemals auf Englisch. Wenn die Antwort lautet, dass nichts Relevantes zu sehen ist, antworte mit dem einzelnen Wort: nichts',
  ar: 'أجب دائماً باللغة العربية فقط، مشكّلةً بالتشكيل الكامل والصحيح على الحروف، واكتب الشدّة (ّ) على كل حرف مضعّف دون استثناء، واكتب الهمزة في كرسيّها (أ وإ وآ)، والتاء المربوطة (ة) لا الهاء، والألف المقصورة (ى) لا الياء، ولا تكتب أي حرف صيني أو ياباني أو كوري أو سيريلي في الوصف، حتى يُنطق الكلام صحيحاً. إذا كانت الإجابة أنه لا يظهر شيء مهم، فأجب بكلمة واحدة: لا شيء',
  tr: 'Her zaman Türkçe yanıt ver, asla İngilizce değil. Eğer cevabı görünür bir şey olmadığıysa, tek kelimeyle yanıt ver: yok',
};

const TEXTS: Record<SpokenLanguage, Record<AssistMode, ModeText>> = {
  en: {
    guide: {
      prompt:
        'Describe the scene in one short sentence of under 20 words: the main objects and where they are around the person. Always describe something, even a blank wall.',
    },
    read: {
      prompt:
        'Read aloud any large, clearly legible text (a sign, label, or screen). Say ONLY the text. If no readable text, say: none',
    },
    find: {
      prompt:
        'Locate the nearest doorway or entrance. Give one short direction sentence (clock position + distance). If none, say: none',
    },
    person: {
      prompt:
        'Report any person you can see and where they are (clock position, approximate distance). If no people, say: none',
    },
    social: {
      // Social context a blind user cannot get from sound: who is there, what
      // they are doing, and the facial expression / mood that carries tone.
      prompt:
        'A person may be talking to the user. In one short sentence say: how many people are visible, what the closest person is doing, and their apparent expression or mood. If no people, say: none',
    },
    hazard: {
      prompt:
        'Report ONLY an immediate walking hazard in the path (obstacle, step, liquid, object, open door). One urgent short sentence. If none, say: none',
      system: 'When there is no hazard, reply with the single word: none',
    },
    ask: {
      // The one mode whose prompt the user supplies (--question). The fixed
      // frame below teaches the "not in view -> none" contract so a question
      // with no visible answer stays silent instead of being guessed.
      prompt:
        'Answer the question at the end of this message using only what is visible. One short sentence. If the image does not answer it, say: none',
      system:
        'Answer only from what is visible. If the image does not answer the question, reply with the single word: none',
    },
  },
  de: {
    guide: {
      prompt:
        'Beschreibe die Szene in einem kurzen Satz mit weniger als 20 Wörtern: die wichtigsten Objekte und wo sie sich um die Person herum befinden. Beschreibe immer etwas, auch eine leere Wand.',
    },
    read: {
      prompt:
        'Lies jeden deutlich lesbaren Text vor (Schild, Etikett oder Bildschirm) und gib nur den Text wieder. Nur wenn kein lesbarer Text zu sehen ist, antworte mit dem einen Wort: nichts',
    },
    find: {
      prompt:
        'Finde die nächste Tür oder den nächsten Eingang und gib eine kurze Richtung in einem Satz an (Uhrzeit und Entfernung). Nur wenn keine Tür zu sehen ist, antworte mit dem einen Wort: nichts',
    },
    person: {
      prompt:
        'Ist eine Person zu sehen? Dann sage in einem kurzen Satz, wo sie ist (Uhrzeit, ungefährer Abstand). Nur wenn niemand zu sehen ist, antworte mit dem einen Wort: nichts',
    },
    social: {
      prompt:
        'Vielleicht spricht eine Person mit dem Nutzer. Sage in einem kurzen Satz: wie viele Personen zu sehen sind, was die nächste Person tut und welchen Gesichtsausdruck oder welche Stimmung sie hat. Nur wenn niemand zu sehen ist, antworte mit dem einen Wort: nichts',
    },
    hazard: {
      prompt:
        'Melde AUSSCHLIESSLICH eine unmittelbare Gefahr im Weg (Hindernis, Stufe, Flüssigkeit, Gegenstand, offene Tür) in einem dringenden kurzen Satz. Nur wenn es keine Gefahr gibt, antworte mit dem einen Wort: nichts',
      system: 'Wenn es keine Gefahr gibt, antworte mit dem einen Wort: nichts',
    },
    ask: {
      prompt:
        'Beantworte die Frage am Ende dieser Nachricht nur mit dem, was sichtbar ist, in einem kurzen Satz. Nur wenn das Bild die Frage nicht beantwortet, antworte mit dem einen Wort: nichts',
      system:
        'Antworte nur mit dem, was sichtbar ist. Wenn das Bild die Frage nicht beantwortet, antworte mit dem einen Wort: nichts',
    },
  },
  ar: {
    guide: {
      prompt:
        'صف المشهد في جملة قصيرة من أقل من عشرين كلمة: الأشياء الرئيسية وأين توجد حول الشخص. صف دائماً شيئاً، حتى لو كان جداراً فارغاً.',
    },
    read: {
      prompt:
        'اقرأ بصوت عالٍ أي نص كبير وواضح (لافتة أو ملصق أو شاشة) واكتفِ بالنص فقط. فقط إذا لم يوجد نص مقروء، فأجب بكلمة واحدة: لا شيء',
    },
    find: {
      prompt:
        'حدد أقرب باب أو مدخل وأعطِ توجيهاً قصيراً في جملة واحدة (اتجاه الساعة والمسافة). فقط إذا لم يظهر باب، فأجب بكلمة واحدة: لا شيء',
    },
    person: {
      prompt:
        'هل يظهر شخص؟ إن ظهر فقل في جملة قصيرة أين يوجد (اتجاه الساعة، المسافة التقريبية). فقط إذا لم يظهر أحد، فأجب بكلمة واحدة: لا شيء',
    },
    social: {
      prompt:
        'قد يتحدث شخص ما مع المستخدم. قل في جملة قصيرة: كم شخصاً ظاهر، ماذا يفعل أقرب شخص، وما الذي يبدو على وجهه من تعبير أو مزاج. فقط إذا لم يظهر أحد، فأجب بكلمة واحدة: لا شيء',
    },
    hazard: {
      prompt:
        'أبلغ فقط عن خطر مباشر في طريق المشي (عائق أو درجة أو سائل أو جسم أو باب مفتوح) في جملة قصيرة عاجلة. فقط إذا لم يوجد خطر، فأجب بكلمة واحدة: لا شيء',
      system: 'إذا لم يوجد خطر، فأجب بكلمة واحدة: لا شيء',
    },
    ask: {
      prompt:
        'أجب عن السؤال في نهاية هذه الرسالة اعتماداً على ما هو ظاهر فقط، في جملة قصيرة. فقط إذا لم تجب الصورة عن السؤال، فأجب بكلمة واحدة: لا شيء',
      system:
        'أجب اعتماداً على ما هو ظاهر فقط. إذا لم تجب الصورة عن السؤال، فأجب بكلمة واحدة: لا شيء',
    },
  },
  tr: {
    guide: {
      prompt:
        'Sahneyi 20 kelimeden kısa tek bir cümleyle anlat: ana nesneler ve kişinin çevresinde nerede oldukları. Her zaman bir şey anlat, boş bir duvar bile olsa.',
    },
    read: {
      prompt:
        'Büyük ve net okunabilen herhangi bir metni yüksek sesle oku (tabela, etiket veya ekran) ve yalnızca metni söyle. Yalnızca okunabilir metin yoksa tek kelimeyle yanıt ver: yok',
    },
    find: {
      prompt:
        'En yakın kapıyı veya girişi bul ve tek bir kısa yön cümlesi ver (saat konumu ve mesafe). Yalnızca kapı görünmüyorsa tek kelimeyle yanıt ver: yok',
    },
    person: {
      prompt:
        'Görüntüde bir kişi var mı? Varsa tek bir kısa cümleyle nerede olduğunu söyle (saat konumu, yaklaşık mesafe). Yalnızca kimse görünmüyorsa tek kelimeyle yanıt ver: yok',
    },
    social: {
      prompt:
        'Bir kişi kullanıcıyla konuşuyor olabilir. Tek bir kısa cümleyle şunları söyle: kaç kişi görünüyor, en yakındaki kişi ne yapıyor ve yüzündeki ifade veya ruh hali nasıl. Yalnızca kimse görünmüyorsa tek kelimeyle yanıt ver: yok',
    },
    hazard: {
      prompt:
        'YALNIZCA yürüme yolundaki ani bir tehlikeyi (engel, basamak, sıvı, nesne, açık kapı) tek aceleci kısa cümleyle bildir. Yalnızca tehlike yoksa tek kelimeyle yanıt ver: yok',
      system: 'Tehlike yoksa tek kelimeyle yanıt ver: yok',
    },
    ask: {
      prompt:
        'Bu mesajın sonundaki soruyu yalnızca görünenlere dayanarak tek kısa cümleyle yanıtla. Yalnızca görüntü soruyu yanıtlamıyorsa tek kelimeyle yanıt ver: yok',
      system:
        'Yalnızca görünenlere dayanarak yanıtla. Görüntü soruyu yanıtlamıyorsa tek kelimeyle yanıt ver: yok',
    },
  },
};

/** `ask` with no question typed yet: what the model should do with the frame. */
const ASK_FALLBACK: Record<SpokenLanguage, string> = {
  en: 'Describe anything in view that answers an everyday question: objects and their state, colour, or position.',
  de: 'Beschreibe alles im Bild, das eine alltägliche Frage beantwortet: Objekte und ihr Zustand, Farbe oder Position.',
  ar: 'صف أي شيء ظاهر يجيب عن سؤال يومي: الأشياء وحالتها أو لونها أو موقعها.',
  tr: 'Sıradan bir soruyu yanıtlayan herhangi bir şeyi anlat: nesneler ve durumları, renkleri veya konumları.',
};

export interface ModeSpec {
  /** If true, the returned text is checked against the "nothing to report" words and may be silent. */
  canBeSilent: boolean;
  /**
   * If true, one clause of the answer may be deleted when the model mixes
   * another script into the sentence: each clause of this answer is a statement
   * that stands on its own. False where the whole answer is the one thing that
   * was asked, because deleting a clause can delete the answer itself.
   */
  prunable: boolean;
  /** Short label for the UI. */
  label: string;
  /** Speech urgency for this mode. */
  priority: Priority;
  /**
   * Keyboard key that selects this mode during a live run. Declared here so
   * that adding a mode cannot leave the key map, the help text and the tab
   * cycle out of sync (they are all derived from this table).
   */
  key: string;
  /** One-line description of the mode, shown by --help. */
  hint: string;
}

export const MODES: Record<AssistMode, ModeSpec> = {
  guide: {
    key: 'g',
    hint: 'describe the whole scene',
    label: 'Describe scene',
    canBeSilent: false,
    prunable: true,
    priority: 'normal',
  },
  read: {
    key: 'r',
    hint: 'read signs / labels / screens aloud',
    label: 'Read text',
    canBeSilent: true,
    prunable: false,
    priority: 'normal',
  },
  find: {
    key: 'f',
    hint: 'locate the nearest doorway',
    label: 'Find door',
    canBeSilent: true,
    prunable: false,
    priority: 'normal',
  },
  person: {
    key: 'p',
    hint: 'report people and where they are',
    label: 'Find person',
    canBeSilent: true,
    prunable: true,
    priority: 'normal',
  },
  social: {
    key: 's',
    hint: 'who is here, what they are doing, their expression / mood',
    label: 'Read people',
    canBeSilent: true,
    prunable: true,
    priority: 'normal',
    // Social context a blind user cannot get from sound: who is there, what
    // they are doing, and the facial expression / mood that carries tone.
  },
  hazard: {
    key: 'h',
    hint: 'urgent obstacle warnings only; an identical warning is not repeated',
    label: 'Hazards',
    canBeSilent: true,
    prunable: false,
    priority: 'high',
  },
  ask: {
    key: 'a',
    hint: 'answer YOUR question about each frame (see --question)',
    label: 'Answer a question',
    canBeSilent: true,
    prunable: false,
    priority: 'normal',
    // The one mode whose prompt the user supplies (--question). The fixed
    // frame below teaches the "not in view -> none" contract so a question
    // with no visible answer stays silent instead of being guessed.
  },
};

/* ------------------------------------------------------------------------ *
 * Everything below is DERIVED from the table above.
 *
 * The tab cycle, the key map, the CLI's list of valid modes and the help text
 * all come from MODES, so adding a mode means adding one entry here (plus its
 * name to the AssistMode union) - nothing else can drift out of sync.
 * ------------------------------------------------------------------------ */

/** Modes in help / tab-cycle order: declaration order in MODES. */
export const MODE_ORDER = Object.keys(MODES) as AssistMode[];

/** keyboard key -> mode, used by the live key handler. */
export const MODE_BY_KEY = Object.fromEntries(
  MODE_ORDER.map((m) => [MODES[m].key, m]),
) as Record<string, AssistMode>;

/**
 * True when `value` names a mode. Hosts that accept a mode from an untrusted
 * boundary (argv, JSON body) validate with this before casting.
 */
export function isAssistMode(value: unknown): value is AssistMode {
  return (
    typeof value === 'string' &&
    Object.prototype.hasOwnProperty.call(MODES, value)
  );
}

/**
 * The user-turn prompt for a mode, in `lang`. `ask` is the one mode whose
 * prompt is not fixed: the user supplies the question (--question, or typed at
 * runtime). An empty question falls back to that language's open ask.
 */
export function resolvePrompt(
  mode: AssistMode,
  question: string,
  lang: SpokenLanguage,
): string {
  if (mode === 'ask') {
    return question.trim() || ASK_FALLBACK[lang];
  }
  return TEXTS[lang][mode].prompt;
}

/**
 * The system prompt for a mode in `lang`: the shared English safety rules,
 * this language's answer rules, and this mode's extra rules.
 *
 * The English block is byte-identical for every language on purpose (see the
 * header). Only the modes with extra rules get a distinct system prompt, so
 * `engine.test.ts`, which recovers a request's mode from it, maps the other
 * modes onto `guide`.
 */
export function systemPrompt(mode: AssistMode, lang: SpokenLanguage): string {
  const parts = [SYSTEM, LANG_RULES[lang]];
  const extra = TEXTS[lang][mode].system;
  if (extra) parts.push(extra);
  return parts.join('\n');
}

/**
 * What a model answers when it has nothing to report. One set per language:
 * matching only the English word would speak the foreign equivalent out loud.
 * These must stay in step with the sentinel word each prompt names in
 * `LANG_RULES`.
 */
const NONE_WORDS: Record<SpokenLanguage, readonly string[]> = {
  en: ['none', 'nothing', 'no', 'nil', 'nope', 'nada'],
  de: ['nichts', 'keins', 'keine', 'kein', 'nein', 'none', 'nothing'],
  ar: ['لا شيء', 'لا شئ', 'لا يوجد', 'لا احد', 'لا', 'none', 'nothing'],
  tr: ['yok', 'yoktur', 'hiç', 'hiçbir', 'bir', 'none', 'nothing'],
};

/**
 * Whole answers that mean "there is nothing here". Matched against the folded
 * answer with the "I see / on the table" frame removed, so they anchor at the
 * start. `` is avoided everywhere: it is defined on ASCII word characters,
 * so it silently fails after Arabic letters.
 */
const NOTHING_PHRASES: Record<SpokenLanguage, readonly RegExp[]> = {
  en: [
    /^no (readable |visible |legible )?(text|sign|doors?|people|person|hazards?|obstacles?|steps?)( to (see|read))?(\s|$)/,
    /^there (is|are) nothing( here| visible| in (the )?(frame|view|image))?(\s|$)/,
    /^nothing (here|visible|in (the )?(frame|view|image))|(to read|to see)(\s|$)/,
    // qwen truncates "no text" into this often enough to keep matching it.
    /^no ne(\s|$)/,
  ],
  de: [
    // The noun carries the case, so it is followed by an optional inflected
    // adjective ("kein lesbarer Text") and by the plural it actually takes.
    /^(kein[emrs]?|keinerlei) ((gut|klar|deutlich|lesbar|sichtbar|gross|groß)[a-zäöüß]* )*(text(e|en)?|schrift(en)?|schild(er)?|t[üu]r(en)?|eingang([äa]nge)?|objekt(e)?|hindernis(se)?|stufe(n)?|gefahr(en)?|stufe(n)?|mensch(en)?|person(en)?)(\s|$)/i,
    /^(da|hier|im bild|auf dem bild|im rahmen) (ist|sind|war|befindet sich) (ja )?(gar )?nichts(\s|$)/i,
    /^(aktuell|zurzeit|momentan|gerade) (ist )?nichts(\s|$)/i,
    /^(keine|kein) (antwort|angabe)(\s|$)/i,
  ],
  ar: [
    /^(لا شيء|لا شئ|لا احد|لا يوجد( شيء)?|لا توجد( شيء)?|ليست هناك|ليس هناك)(\s|$)/u,
    /^لا (يوجد |توجد )?[^ ]*(نص|كتابه|لافت|باب|ابواب|مدخل|شخص|اشخاص|خطر|عائق|درج|سلم)[^ ]*(\s|$)/u,
    /^(الكادر|الصوره|المشهد) (فارغ|مظلم|مظلمه|معتم)(\s|$)/u,
  ],
  tr: [
    /^(herhangi bir |bir |hiçbir |hiç )?(şey|kimse|kapı|merdiven|basamak|engel|tehlike|metin|yazı|nesne|obje|insan|kişi)( yok| bulunmuyor| görünmüyor| göremiyorum)(\s|$)/i,
    // Without the verb, "nothing" / "nobody" on its own is still a refusal.
    /^(hiç( bir)? )?(şey|kimse|nesne)(\s|$)/i,
    /^(masa|oda|cadde|sokak|görüntü|kare) (boş|karanlık)(\s|$)/i,
  ],
};

/**
 * "I cannot see / read / tell" answers. They are only silence while they are
 * short: "I cannot see a menu but there is a kettle behind you" carries real
 * information, so a longer answer is spoken.
 */
const CANNOT_PHRASES: Record<SpokenLanguage, readonly RegExp[]> = {
  en: [
    /^(i )?(cannot|can'?t|don'?t|do not) (see|tell|determine|make out|read|say)(\s|$)/,
  ],
  de: [/^(ich )?kann (leider )?(es )?(nicht|nichts|keine|keinen|kein)(\s|$)/i],
  ar: [/^(لا اعرف|لا استطيع|لا يمكنني|غير قادر|لا يبدو|غير واضح)(\s|$)/u],
  tr: [
    /^(göremiyorum|goremıyorum|bilmiyorum|okuyamıyorum|net değil|belli değil)(\s|$)/i,
  ],
};

/** Above this word count a "cannot" answer is treated as detail, not silence. */
const CANNOT_MAX_WORDS = 8;

const ARABIC_DIACRITICS = /[\u064B-\u0652\u0670\u0640]/gu;

/**
 * A answer into the form every matcher above expects: trimmed, single-spaced,
 * lower-cased. Arabic additionally loses its vowel marks and the alif / ta
 * marbuta / final ya spellings that models mix, which no regex can cover twice.
 */
export function foldArabic(text: string): string {
  return fold(text, 'ar');
}

function fold(text: string, lang: SpokenLanguage): string {
  const t = text.trim().replace(/\s+/gu, ' ').toLowerCase();
  if (lang !== 'ar') return t;
  return t
    .replace(ARABIC_DIACRITICS, '')
    .replace(/[أإآٱ]/gu, 'ا')
    .replace(/ة/gu, 'ه')
    .replace(/ى/gu, 'ي');
}

/**
 * Arabic as it is written and spoken: the vowel marks stay, because the voice
 * needs them. Tatweel is a decorative join that stands for no sound, and a
 * vowel mark with no letter in front of it belongs to no letter, so both go.
 */
export function writeArabic(text: string): string {
  return text
    .replace(/\u0640/gu, '')
    .replace(/(?<![\p{L}\p{M}])[\u064B-\u0652\u0670]+/gu, '')
    .trim();
}

/**
 * Letters whose several spellings `fold()` merges. A matcher written from a
 * folded word has to accept every spelling that was merged, and a vowel mark
 * after every letter, since the answer it now runs on still carries them.
 */
const AR_FOLDED_LETTERS: Record<string, string> = {
  ا: '[أإآٱا]',
  ه: '[هة]',
  ي: '[يى]',
};
const AR_MARK_RUN = '[\\u064B-\\u0652\\u0670]*';

/** One folded Arabic word as a pattern that also matches its voweled text. */
function arFoldedWord(folded: string): string {
  let source = '';
  for (const ch of folded) {
    if (ch === ' ') source += '\\s+';
    else source += (AR_FOLDED_LETTERS[ch] ?? ch) + AR_MARK_RUN;
  }
  return source;
}

/**
 * Openers the model puts in front of the answer, written in the folded
 * spelling: the framing, and first-person verbs that would be nonsense spoken
 * at a blind user ("I'm sitting in a chair"). Turkish marks the person with a
 * suffix rather than a leading word, so it has no first-person rule.
 */
const AR_FRAME_OPENERS = [
  'اري',
  'اشاهد',
  'في الصوره',
  'الصوره تظهر',
  'الصوره تحتوي',
  'الصوره فيها',
  'يوجد هناك',
  'هناك',
  'يوجد',
];
/** First-person verbs; the stem alone is enough to recognise them. */
const AR_FRAME_SUBJECTS = [
  'جالس',
  'واقف',
  'مستلق',
  'امسك',
  'ارتدي',
  'ابتسم',
  'انظر',
  'اتحدث',
  'امشي',
  'اقرا',
  'اظهر',
];

/**
 * The Arabic rules, built from the folded tables: every letter of every word
 * also accepts its other spellings and any vowel mark, since the text they now
 * run on is the answer as written, marks included. `\b` is not used anywhere —
 * it is defined on ASCII word characters and fails after an Arabic letter.
 */
const AR_FRAME_PREFIXES: readonly RegExp[] = [
  new RegExp(`^(?:${AR_FRAME_OPENERS.map(arFoldedWord).join('|')})\\s+`, 'u'),
  // "I am" plus a scene verb. The stem is followed by whatever suffix and
  // marks the word carries, up to the end of that word.
  new RegExp(
    `^${arFoldedWord('انا')}\\s+(?=(?:${AR_FRAME_SUBJECTS.map(arFoldedWord).join('|')})[\\p{L}\\p{M}]*(?![\\p{L}\\p{M}]))`,
    'u',
  ),
];

/**
 * Openers a model puts in front of the answer: the "I see / the image shows"
 * framing, and first-person verbs that would be nonsense spoken at a blind
 * user ("I'm sitting in a chair"). Turkish marks the person with a suffix
 * rather than a leading word, so it has no first-person rule.
 */
const FRAME_PREFIXES: Record<SpokenLanguage, readonly RegExp[]> = {
  en: [
    /^(i can see|i see|the (image|photo|picture|frame) (shows|depicts|contains)|there (is|are|seems to be|appears to be))\s+(that\s+)?/i,
    /^(?:i(?:['’]m|\s+am)|it(?:['’]s|\s+is))\s+(?=(?:sit|stand|li|lean|hold|wear|smil|look|talk|walk|pos|kneel|crouch|bend|read|show|sat|stoo|held|wore)[a-z]*(\b|\s))/i,
  ],
  de: [
    /^(?:ich (?:sehe|erkenne|entdecke)|das bild (?:zeigt|enthält)|im bild (?:ist|sieht man)|es gibt|hier (?:ist|gibt es))\s+(?:dass\s+)?/i,
    /^ich\s+(?=(?:sitze|stehe|liege|lehne|halte|trage|lächle|schaue|spreche|gehe|knie|beuge|lese|zeige|saß|stand|hielt|schrieb)\b)/i,
  ],
  ar: AR_FRAME_PREFIXES,
  tr: [/^(?:görüyorum|görüntüde|resimde|şunu görüyorum|burada)\s+/i],
};

/** Sentence-final punctuation, including the Arabic comma and question mark. */
const TRAILING_PUNCT = /[.!?…،؛:;؟]+$/u;

function stripFrame(text: string, lang: SpokenLanguage): string {
  let t = fold(text, lang).replace(TRAILING_PUNCT, '');
  for (const re of FRAME_PREFIXES[lang]) {
    t = t.replace(re, '').trim();
  }
  return t;
}

function isRefusal(text: string, lang: SpokenLanguage): boolean {
  const t = fold(text, lang).replace(TRAILING_PUNCT, '');
  if (!t) return true;
  const words = NONE_WORDS[lang];
  if (words.includes(t)) return true;
  // "no no" / "yok yok": the same refusal repeated is still just a refusal.
  const parts = t.split(' ');
  if (parts.length > 1 && parts.every((w) => words.includes(w))) return true;
  if (NOTHING_PHRASES[lang].some((re) => re.test(t))) return true;
  // Small models answer a German or Turkish prompt with the English "nothing".
  if (lang !== 'en' && NOTHING_PHRASES.en.some((re) => re.test(t))) return true;
  return (
    parts.length <= CANNOT_MAX_WORDS &&
    CANNOT_PHRASES[lang].some((re) => re.test(t))
  );
}

/**
 * A bare non-answer ("none", "nichts", "لا شيء", "yok"). Even `guide` can
 * produce one when the model gives up (dark frame, blur), and speaking the
 * word for "nothing" at a blind user is useless, so this is filtered in every
 * mode. Distinct from `isNone()`, which also accepts a whole sentence that
 * reports nothing: a sentence may still be worth speaking, a bare refusal
 * never is.
 */
export function isBareNone(text: string, lang: SpokenLanguage): boolean {
  const t = fold(text, lang)
    .replace(/[.,!?:;"'’”„`.]+/gu, ' ')
    .replace(/\s+/gu, ' ')
    .trim();
  if (isRefusal(t, lang)) return true;
  // A truncated refusal stem only means "nothing" when it is the whole answer:
  // "none of the doors are open, one is on the left" carries real information.
  const words = t.split(' ');
  if (words.length > 3) return false;
  const stems = NONE_WORDS[lang];
  return words.every((w) =>
    stems.some((word) => word.startsWith(w) && w.length >= 2),
  );
}

/** True when the model signalled "nothing to report" for a silent-capable mode. */
export function isNone(text: string, lang: SpokenLanguage): boolean {
  if (isBareNone(text, lang)) return true;
  const framed = stripFrame(text, lang);
  return !framed || isRefusal(framed, lang);
}

const LATIN_SCRIPT = /\p{Script=Latin}/u;
const ARABIC_SCRIPT = /\p{Script=Arabic}/u;
const LETTER = /\p{L}/gu;

/**
 * Scripts an answer may use. Arabic also admits Latin brand names and acronyms;
 * the other supported languages have no comparable reason to mix scripts.
 */
const ANSWER_SCRIPTS: Record<SpokenLanguage, readonly RegExp[]> = {
  en: [LATIN_SCRIPT],
  de: [LATIN_SCRIPT],
  ar: [ARABIC_SCRIPT, LATIN_SCRIPT],
  tr: [LATIN_SCRIPT],
};

/**
 * Which way a sentence was written: Arabic letters, or something else. `null`
 * when there is no letter in it at all.
 *
 * A conversation reads this before it asks a model anything. The one microphone
 * picks up either person, so the script an answer arrived in is evidence, while a
 * model's opinion about a sentence is only an opinion.
 */
export function inputScript(text: string): 'arabic' | 'other' | null {
  let arabic = 0;
  let other = 0;
  for (const [letter] of text.matchAll(LETTER)) {
    if (ARABIC_SCRIPT.test(letter)) arabic++;
    else other++;
  }
  if (arabic === 0 && other === 0) return null;
  return arabic > other ? 'arabic' : 'other';
}

function hasForeignLetter(text: string, lang: SpokenLanguage): boolean {
  const allowed = ANSWER_SCRIPTS[lang];
  for (const [letter] of text.matchAll(LETTER)) {
    if (!allowed.some((script) => script.test(letter))) return true;
  }
  return false;
}

/**
 * True when a spoken answer mixes letters from outside the selected language.
 *
 * `read` is exempt because its content is the visible text, not a description. A
 * translation is held to a stricter rule than this one — see
 * `conversation/translate.ts`.
 */
export function isScriptContaminated(
  text: string,
  lang: SpokenLanguage,
  mode: AssistMode,
): boolean {
  if (mode === 'read') return false;
  return hasForeignLetter(text, lang);
}

/** Punctuation one clause of a spoken answer ends with. */
const CLAUSE_MARK = /[،؛,;.!?。؟]/u;
/** The same class, captured so a split keeps every mark beside its own clause. */
const CLAUSE_MARKS = /([،؛,;.!?。؟])/u;
/** The clause marks that already end a sentence. */
const SENTENCE_END = /[.!?。؟]/u;

/**
 * Keeps the clauses of a contaminated answer that are clean, and drops the ones
 * that are not. Returns `null` when no clause survives, which is the caller's
 * signal to treat the answer as unusable.
 *
 * A clause is dropped whole and never cut short: `وَالْ يَمِينُهُ` ("and on its
 * right", with the thing itself gone) reads as an instruction to reach for
 * something the answer never named. These answers state one fact per clause, so
 * what is left after a drop is still true on its own.
 */
export function dropForeignClauses(
  text: string,
  lang: SpokenLanguage,
): string | null {
  // The separator is captured so the surviving clauses keep their own marks.
  const parts = text.split(CLAUSE_MARKS);
  const kept: string[] = [];
  for (let i = 0; i < parts.length; i += 2) {
    const clause = (parts[i] ?? '').trim();
    if (!clause || hasForeignLetter(clause, lang)) continue;
    kept.push(clause + (parts[i + 1] ?? ''));
  }
  if (kept.length === 0) return null;
  let out = kept.join(' ').replace(/\s+/gu, ' ').trim();
  // A clause that ended with a comma was not the end of the sentence; read
  // aloud it trails off mid-thought, so close it instead.
  const last = out.at(-1);
  if (last && CLAUSE_MARK.test(last) && !SENTENCE_END.test(last)) {
    out = `${out.slice(0, -1)}.`;
  }
  return out || null;
}

/**
 * Clean text for a voice: markdown, quotes and stray whitespace removed, Arabic in
 * the form the voice expects, and the first letter capitalised where the language has
 * case.
 *
 * A transcription and a translation arrive through this rather than through
 * `normalize()`: their first words are already the content. Stripping a caption
 * opener from a person's sentence would translate «Ich sehe einen Hund» as
 * «einen Hund».
 */
export function normalizeForSpeech(raw: string, lang: SpokenLanguage): string {
  let t = unframed(raw);
  // The vowel marks survive into the answer: the voice needs them to pronounce the
  // sentence. Only the things that stand for no sound are dropped.
  if (lang === 'ar') t = writeArabic(t);
  // Capitalising helps Latin-script TTS mark the start of a sentence. Arabic has no
  // case, and Turkish maps i -> İ, so other languages are left alone.
  if (t && (lang === 'en' || lang === 'de'))
    t = t.charAt(0).toUpperCase() + t.slice(1);
  return t;
}

/** Markdown, quotes and whitespace, and nothing else. */
function unframed(raw: string): string {
  // Trim *before* removing the quotes: models pad their answer with newlines, and a
  // quote after that whitespace is still framing, not part of the scene.
  return raw
    .replace(/[\r\n]+/gu, ' ')
    .replace(/[*_#`>]/gu, '')
    .trim()
    .replace(/^["'“”]+|["’“”]+$/gu, '')
    .trim()
    .replace(/\s+/gu, ' ')
    .trim();
}

/**
 * Clean model output for speech: strip markdown, quotes and the framing a model adds
 * around the answer ("I see", "The image shows", first-person verbs), then hand the
 * sentence to `normalizeForSpeech()`.
 */
export function normalize(raw: string, lang: SpokenLanguage): string {
  let t = unframed(raw);
  for (const re of FRAME_PREFIXES[lang]) {
    t = t.replace(re, '');
  }
  return normalizeForSpeech(t, lang);
}
