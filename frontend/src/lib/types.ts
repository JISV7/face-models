export type EmotionKey =
  | "angry"
  | "disgust"
  | "fear"
  | "happy"
  | "sad"
  | "surprise"
  | "neutral";

export type EmotionScores = Record<EmotionKey, number>;

export interface FaceRegion {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface FaceResult {
  dominant_emotion: EmotionKey | string;
  confidence: number;
  scores: EmotionScores;
  region: FaceRegion;
}

export interface AnalyzeResponse {
  faces_detected: number;
  latency_ms: number;
  faces: FaceResult[];
}

export interface HealthResponse {
  status: string;
  model: string;
}
