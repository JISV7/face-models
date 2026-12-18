import type { EmotionKey } from "./types";

export const EMOTIONS: EmotionKey[] = [
  "happy",
  "surprise",
  "neutral",
  "sad",
  "angry",
  "fear",
  "disgust",
];

export const EMOTION_LABELS: Record<EmotionKey, string> = {
  angry: "Enojo",
  disgust: "Disgusto",
  fear: "Miedo",
  happy: "Felicidad",
  sad: "Tristeza",
  surprise: "Sorpresa",
  neutral: "Neutral",
};

export function emotionLabel(key: string): string {
  return EMOTION_LABELS[key as EmotionKey] ?? key;
}

export function formatPercent(value: number): string {
  return `${value.toFixed(2)}%`;
}
