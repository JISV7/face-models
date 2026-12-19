import type { AnalyzeResponse, HealthResponse } from "./types";

const STORAGE_KEY = "emotion_api_base_url";
export const DEFAULT_BASE_URL = "http://127.0.0.1:8000";

export function normalizeBaseUrl(url: string): string {
  return url.trim().replace(/\/+$/, "");
}

export function getApiBaseUrl(): string {
  if (typeof window === "undefined") return DEFAULT_BASE_URL;
  const stored = window.localStorage.getItem(STORAGE_KEY);
  const value = stored?.trim() ? stored : DEFAULT_BASE_URL;
  return normalizeBaseUrl(value);
}

export function setApiBaseUrl(url: string): string {
  const normalized = normalizeBaseUrl(url);
  if (typeof window !== "undefined") {
    window.localStorage.setItem(STORAGE_KEY, normalized);
  }
  return normalized;
}

export async function checkHealth(baseUrl: string): Promise<HealthResponse> {
  const res = await fetch(`${normalizeBaseUrl(baseUrl)}/health`, {
    method: "GET",
  });
  if (!res.ok) {
    throw new Error(`No se pudo conectar (${res.status})`);
  }
  return (await res.json()) as HealthResponse;
}

export async function analyzeImage(
  baseUrl: string,
  file: Blob,
  fileName = "capture.jpg",
  signal?: AbortSignal,
): Promise<AnalyzeResponse> {
  const form = new FormData();
  const name = file instanceof File && file.name ? file.name : fileName;
  form.append("file", file, name);

  const res = await fetch(`${normalizeBaseUrl(baseUrl)}/api/v1/analyze`, {
    method: "POST",
    body: form,
    signal,
  });

  if (!res.ok) {
    let detail = `Error del servidor (${res.status})`;
    try {
      const data = (await res.json()) as { detail?: string };
      if (typeof data?.detail === "string" && data.detail) {
        detail = data.detail;
      }
    } catch {
      // ignore JSON parse errors
    }
    throw new Error(detail);
  }

  return (await res.json()) as AnalyzeResponse;
}
