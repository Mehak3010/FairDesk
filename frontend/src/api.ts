/** Thin API client. The API URL and key are configured in the UI and kept in
 * localStorage so a reviewer can point the build at their own deployment. */

const LS_URL = 'fairdraw.apiUrl';
const LS_KEY = 'fairdraw.apiKey';

export function getApiUrl(): string {
  return localStorage.getItem(LS_URL) ?? import.meta.env.VITE_API_URL ?? '';
}

export function getApiKey(): string {
  return localStorage.getItem(LS_KEY) ?? import.meta.env.VITE_API_KEY ?? '';
}

export function setApiConfig(url: string, key: string): void {
  localStorage.setItem(LS_URL, url.trim());
  localStorage.setItem(LS_KEY, key.trim());
}

export class ApiError extends Error {
  constructor(
    public code: string,
    message: string,
    public status: number
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const base = getApiUrl().replace(/\/$/, '');
  if (!base) throw new ApiError('NO_CONFIG', 'Set the API URL and key first.', 0);

  const res = await fetch(`${base}${path}`, {
    ...init,
    headers: {
      'content-type': 'application/json',
      'x-api-key': getApiKey(),
      ...(init?.headers ?? {}),
    },
  });

  const text = await res.text();
  const body = text ? JSON.parse(text) : {};
  if (!res.ok) {
    throw new ApiError(body.error ?? 'ERROR', body.message ?? res.statusText, res.status);
  }
  return body as T;
}

export type DropStatus = 'SCHEDULED' | 'OPEN' | 'CLOSING' | 'CLOSED' | 'DRAWN';

export interface Drop {
  id: string;
  name: string;
  capacity: number;
  opensAt: string;
  closesAt: string;
  commitment: string;
  status: DropStatus;
  listHash: string | null;
}

export interface EntriesDoc {
  algorithm: string;
  dropId: string;
  listHash: string;
  count: number;
  receipts: string[];
}

export interface ResultDoc {
  algorithm: string;
  dropId: string;
  name: string;
  capacity: number;
  seed: string;
  commitment: string;
  listHash: string;
  count: number;
  receipts: string[];
  winners: string[];
  closedAt: string | null;
  drawnAt: string;
}

export const listDrops = () => request<{ drops: Drop[] }>('/drops');

export const enterDrop = (dropId: string, userId: string) =>
  request<{ receipt: string }>(`/drops/${encodeURIComponent(dropId)}/enter`, {
    method: 'POST',
    body: JSON.stringify({ userId }),
  });

export const getEntries = (dropId: string) =>
  request<EntriesDoc>(`/drops/${encodeURIComponent(dropId)}/entries`);

export const getResult = (dropId: string) =>
  request<ResultDoc>(`/drops/${encodeURIComponent(dropId)}/result`);
