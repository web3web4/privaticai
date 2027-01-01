/**
 * What was found when each model was tried for a job on this project, shown on
 * `/models` so that a choice can be compared.
 *
 * Add a model only after running it: a number here is read as measured. The
 * figures come from `tools/model-bench/`, and the pass that produced them is in
 * `docs/VERIFICATION.md`.
 */
import {
  modelSupportsAudio,
  modelSupportsVision,
  PREFERRED_MODEL,
  PREFERRED_SPEECH_MODEL,
  TASHKEEL_MODEL,
} from '@web3web4/privatic-core';
import type { ModelInfo } from '@web3web4/privatic-core/types';
import type { InstalledModelDto, ModelFactsDto } from '../shared/protocol';
import {
  COHERE_MODEL,
  SIROCCO_MODEL,
  speechInstallCommand,
  WHISPER_MODEL,
} from './speech-engine';

const GB = 1_000_000_000;

const COHERE_CARD = 'https://huggingface.co/CohereLabs/cohere-transcribe-2.0';
const SIROCCO_CARD = 'https://huggingface.co/AI71ai/Sirocco-ASR-v1';

const GEMMA_CARD = 'https://huggingface.co/google/gemma-4-E4B-it';
const ICHKIL_CARD = 'https://huggingface.co/ichkil/ichkil';

const published = (text: string, url = GEMMA_CARD) => ({
  published: { text, url },
});

const wrong = (en: number, de: number, ar: number, tr: number) =>
  `Words wrong: English ${en}%, German ${de}%, Arabic ${ar}%, Turkish ${tr}%`;
const score = (value: number) => `Translation score ${value} of 100`;
const marks = (percent: number) => `${percent}% of vowel marks wrong`;

export const MODEL_FACTS: ModelFactsDto[] = [
  {
    job: 'vision',
    name: PREFERRED_MODEL,
    sizeBytes: 1.9 * GB,
    offer: true,
    default: true,
    speed: '1.5 s a new frame',
    quality: 'Short, direct answers; written for this job',
  },
  {
    job: 'vision',
    name: 'qwen3-vl:4b-instruct',
    sizeBytes: 3.3 * GB,
    offer: true,
    speed: '2.4 s a new frame',
    quality: 'Says where things are as clock positions',
  },
  {
    job: 'vision',
    name: PREFERRED_SPEECH_MODEL,
    sizeBytes: 9.5 * GB,
    offer: true,
    speed: '0.85 s a new frame',
    quality: 'Faster than the default on this Mac',
    ...published('53% on the MMMU Pro picture test'),
  },
  {
    job: 'vision',
    name: 'gemma4:e2b',
    sizeBytes: 7.5 * GB,
    offer: true,
    speed: '0.57 s a new frame',
    quality: 'The fastest tried that answers well',
    ...published('44% on the MMMU Pro picture test'),
  },
  {
    job: 'vision',
    name: 'gemma4:12b',
    sizeBytes: 7.7 * GB,
    offer: false,
    speed: '1.6 s a new frame',
    quality: 'Not scored here',
    ...published('69% on the MMMU Pro picture test'),
  },
  {
    job: 'vision',
    name: 'gemma4:26b',
    sizeBytes: 16.1 * GB,
    offer: false,
    speed: '1.4 s a new frame',
    quality: 'Not scored here',
    ...published('74% on the MMMU Pro picture test'),
  },
  {
    job: 'vision',
    name: 'qwen3.5:9b',
    sizeBytes: 7.6 * GB,
    offer: false,
    speed: '1.5 s a new frame',
    quality: 'Not scored here',
  },
  {
    job: 'vision',
    name: 'lfm3-omni',
    sizeBytes: 2.4 * GB,
    offer: false,
    speed: '0.4 s a new frame',
    quality: 'Not scored here',
  },
  {
    job: 'vision',
    name: 'moondream',
    sizeBytes: 1.7 * GB,
    offer: false,
    rating: 'poor',
    speed: '3.5 s a new frame',
    quality: 'Can repeat one word without end',
  },

  {
    job: 'speech',
    name: PREFERRED_SPEECH_MODEL,
    sizeBytes: 9.5 * GB,
    offer: true,
    default: true,
    rating: 'best',
    speed: '0.35 s a sentence',
    quality: wrong(0, 0, 0, 6),
    ...published('8% words wrong on the FLEURS speech test'),
  },
  {
    job: 'speech',
    name: 'gemma4:e2b',
    sizeBytes: 7.5 * GB,
    offer: true,
    rating: 'good',
    speed: '0.25 s a sentence',
    quality: wrong(0, 3, 0, 13),
    note: 'The smallest that reads all four languages.',
    ...published('9% words wrong on the FLEURS speech test'),
  },
  {
    job: 'speech',
    name: 'gemma4:12b',
    sizeBytes: 7.7 * GB,
    offer: true,
    rating: 'fair',
    speed: '0.7 s a sentence',
    quality: wrong(0, 3, 2, 140),
    note: 'Writes Turkish in other scripts.',
    ...published('6.9% words wrong on the FLEURS speech test'),
  },
  {
    job: 'speech',
    name: 'lfm3-omni',
    sizeBytes: 2.4 * GB,
    offer: true,
    rating: 'fair',
    speed: '0.2 s a sentence',
    quality: wrong(0, 0, 69, 75),
    note: 'For English and German only.',
  },
  {
    job: 'speech',
    name: COHERE_MODEL,
    local: true,
    install: speechInstallCommand(COHERE_MODEL),
    sizeBytes: 2.6 * GB,
    offer: false,
    rating: 'best',
    speed: '0.17 s a sentence',
    quality: wrong(0, 0, 0, 4),
    note: 'Turkish is read by Whisper.',
    ...published(
      '20% words wrong on the Open Universal Arabic test',
      COHERE_CARD,
    ),
  },
  {
    job: 'speech',
    name: SIROCCO_MODEL,
    local: true,
    install: speechInstallCommand(SIROCCO_MODEL),
    sizeBytes: 4.3 * GB,
    offer: false,
    rating: 'good',
    speed: '0.5 s a sentence',
    quality: wrong(0, 0, 0, 4),
    note: 'Non-commercial use only (CC BY-NC 4.0). Reads Arabic dialects; other languages go to Cohere or Whisper.',
    ...published(
      '19% words wrong on the Open Universal Arabic test',
      SIROCCO_CARD,
    ),
  },
  {
    job: 'speech',
    name: WHISPER_MODEL,
    local: true,
    install: speechInstallCommand(WHISPER_MODEL),
    sizeBytes: 1.6 * GB,
    offer: false,
    rating: 'good',
    speed: '0.5 s a sentence',
    quality: wrong(0, 3, 0, 4),
  },

  {
    job: 'translate',
    name: PREFERRED_SPEECH_MODEL,
    sizeBytes: 9.5 * GB,
    offer: true,
    default: true,
    rating: 'good',
    speed: '0.26 s a sentence',
    quality: score(83),
  },
  {
    job: 'translate',
    name: 'translategemma:12b',
    sizeBytes: 8.1 * GB,
    offer: true,
    rating: 'best',
    speed: '0.9 s a sentence',
    quality: score(86),
    note: 'Best on single sentences; weaker with a conference’s context and names.',
  },
  {
    job: 'translate',
    name: 'gemma4:26b',
    sizeBytes: 16.1 * GB,
    offer: true,
    rating: 'best',
    speed: '0.4 s a sentence',
    quality: score(85),
  },
  {
    job: 'translate',
    name: 'translategemma:4b',
    sizeBytes: 3.3 * GB,
    offer: true,
    rating: 'good',
    speed: '0.3 s a sentence',
    quality: score(84),
    note: 'Small. Weaker with a conference’s context and names.',
  },
  {
    job: 'translate',
    name: 'gemma4:12b',
    sizeBytes: 7.7 * GB,
    offer: true,
    rating: 'good',
    speed: '0.45 s a sentence',
    quality: score(83),
  },
  {
    job: 'translate',
    name: 'gemma4:e2b',
    sizeBytes: 7.5 * GB,
    offer: true,
    rating: 'good',
    speed: '0.18 s a sentence',
    quality: score(80),
  },
  {
    job: 'translate',
    name: 'qwen3.5:9b',
    sizeBytes: 7.6 * GB,
    offer: false,
    rating: 'good',
    speed: '0.4 s a sentence',
    quality: score(82),
  },
  {
    job: 'translate',
    name: 'lfm3-omni',
    sizeBytes: 2.4 * GB,
    offer: false,
    rating: 'poor',
    speed: '0.14 s a sentence',
    quality: score(57),
    note: 'Fails into Arabic and Turkish.',
  },

  {
    job: 'tashkeel',
    name: 'Ichkil',
    local: true,
    install: 'pnpm --filter @web3web4/privatic-core add ichkil',
    sizeBytes: 22_000_000,
    offer: false,
    default: true,
    rating: 'best',
    speed: '5 ms a sentence',
    quality: marks(2.5),
    note: 'Cannot change a word.',
    ...published('2.3% marks wrong on the Fadel test set', ICHKIL_CARD),
  },
  {
    job: 'tashkeel',
    name: 'CATT',
    local: true,
    install: 'pnpm tashkeel:setup',
    sizeBytes: 78_000_000,
    offer: false,
    rating: 'best',
    speed: '10 ms a sentence',
    quality: marks(1.3),
    note: 'Cannot change a word.',
  },
  {
    job: 'tashkeel',
    name: 'Kuwain',
    local: true,
    install: 'pnpm tashkeel:setup',
    sizeBytes: 3.1 * GB,
    offer: false,
    rating: 'poor',
    speed: '1.5 s a sentence',
    quality: marks(77.7),
    note: 'Rewords long sentences, so they stay unmarked.',
  },
  {
    job: 'tashkeel',
    name: TASHKEEL_MODEL,
    sizeBytes: 9.5 * GB,
    offer: true,
    default: true,
    rating: 'good',
    speed: '0.9 s a sentence',
    quality: marks(4.9),
  },
  {
    job: 'tashkeel',
    name: 'gemma4:12b',
    sizeBytes: 7.7 * GB,
    offer: false,
    rating: 'good',
    speed: '1.5 s a sentence',
    quality: marks(5.3),
  },
  {
    job: 'tashkeel',
    name: 'gemma4:26b',
    sizeBytes: 16.1 * GB,
    offer: false,
    rating: 'good',
    speed: '1 s a sentence',
    quality: marks(5.9),
  },
  {
    job: 'tashkeel',
    name: 'qwen3.5:9b',
    sizeBytes: 7.6 * GB,
    offer: false,
    rating: 'fair',
    speed: '1.2 s a sentence',
    quality: marks(6.8),
  },
  {
    job: 'tashkeel',
    name: 'gemma4:e2b',
    sizeBytes: 7.5 * GB,
    offer: false,
    rating: 'poor',
    speed: '0.6 s a sentence',
    quality: marks(75),
    note: 'Its answers are mostly rejected, so the sentence stays unmarked.',
  },
  {
    job: 'tashkeel',
    name: 'qwen3-vl:4b-instruct',
    sizeBytes: 3.3 * GB,
    offer: false,
    rating: 'poor',
    speed: '1.1 s a sentence',
    quality: marks(19.3),
  },
];

export function installedModel(model: ModelInfo): InstalledModelDto {
  const takes: InstalledModelDto['takes'] = [];
  if (modelSupportsVision(model)) takes.push('vision');
  if (modelSupportsAudio(model)) takes.push('audio');
  if (model.text !== false) takes.push('text');
  return { ...model, takes };
}
