/**
 * What a host says about itself to a wearer who cannot see it. These are fixed
 * words, never model output.
 */
import type { AssistMode, SpokenLanguage } from '../types.js';

/** What stands between the wearer and an answer. */
export type AnnouncedFault = 'offline' | 'model';

export interface AnnouncedStatus {
  mode: AssistMode;
  running: boolean;
  fault?: AnnouncedFault | null;
}

interface Words {
  modes: Record<AssistMode, string>;
  running: string;
  paused: string;
  faults: Record<AnnouncedFault, string>;
  noQuestion: string;
}

const WORDS: Record<SpokenLanguage, Words> = {
  en: {
    modes: {
      guide: 'Scene',
      read: 'Text',
      find: 'Door',
      person: 'Person',
      social: 'People',
      hazard: 'Hazards',
      ask: 'Question',
    },
    running: 'running',
    paused: 'paused',
    faults: {
      offline: 'The app is not reachable.',
      model: 'The model is not answering.',
    },
    noQuestion: 'I did not hear a question.',
  },
  de: {
    modes: {
      guide: 'Szene',
      read: 'Text',
      find: 'Tür',
      person: 'Person',
      social: 'Personen',
      hazard: 'Gefahren',
      ask: 'Frage',
    },
    running: 'läuft',
    paused: 'pausiert',
    faults: {
      offline: 'Die App ist nicht erreichbar.',
      model: 'Das Modell antwortet nicht.',
    },
    noQuestion: 'Ich habe keine Frage gehört.',
  },
  ar: {
    modes: {
      guide: 'المَشْهَد',
      read: 'النَّص',
      find: 'البَاب',
      person: 'الشَّخْص',
      social: 'النَّاس',
      hazard: 'المَخَاطِر',
      ask: 'سُؤَال',
    },
    running: 'يَعْمَل',
    paused: 'مُتَوَقِّف',
    faults: {
      offline: 'التَّطْبِيقُ غَيْرُ مُتَاح.',
      model: 'النَّمُوذَجُ لَا يُجِيب.',
    },
    noQuestion: 'لَمْ أَسْمَعْ سُؤَالًا.',
  },
  tr: {
    modes: {
      guide: 'Sahne',
      read: 'Metin',
      find: 'Kapı',
      person: 'Kişi',
      social: 'İnsanlar',
      hazard: 'Tehlikeler',
      ask: 'Soru',
    },
    running: 'çalışıyor',
    paused: 'duraklatıldı',
    faults: {
      offline: 'Uygulamaya ulaşılamıyor.',
      model: 'Model yanıt vermiyor.',
    },
    noQuestion: 'Bir soru duymadım.',
  },
};

/** The one or two words that name a mode out loud. */
export function spokenModeName(
  mode: AssistMode,
  language: SpokenLanguage,
): string {
  return WORDS[language].modes[mode];
}

export function statusSentence(
  status: AnnouncedStatus,
  language: SpokenLanguage,
): string {
  const words = WORDS[language];
  const comma = language === 'ar' ? '،' : ',';
  const state = status.running ? words.running : words.paused;
  const sentence = `${words.modes[status.mode]}${comma} ${state}.`;
  return status.fault ? `${sentence} ${words.faults[status.fault]}` : sentence;
}

export function noQuestionSentence(language: SpokenLanguage): string {
  return WORDS[language].noQuestion;
}
