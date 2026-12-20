import type { Action, Media } from "../../shared/schema";
export const url = (item: Media) => "/api/media/" + item.id;
export const thumb = (item: Media) => url(item) + "/preview";
export const bytes = (size: number) => {
  const index = Math.min(4, Math.floor(Math.log2(Math.max(1, size)) / 10));
  return (
    Number((size / 1024 ** index).toFixed(1)) +
    " " +
    ["B", "KB", "MB", "GB", "TB"][index]
  );
};

export const duration = (seconds: number) =>
  Math.floor(seconds / 60) +
  ":" +
  String(Math.floor(seconds % 60)).padStart(2, "0");

export class ApiError extends Error {
  constructor(
    public code: number,
    message: string,
  ) {
    super(message);
  }
}

export async function api<T>(
  path: string,
  method = "GET",
  body?: unknown,
): Promise<T> {
  const headers: Record<string, string> = { "X-Stillframe": "1" };
  if (body !== undefined) headers["Content-Type"] = "application/json";
  const response = await fetch("/api/" + path, {
    method,
    headers,
    body: JSON.stringify(body),
  });
  const data = await response.json();
  if (!response.ok) throw new ApiError(response.status, data.error);
  return data;
}

export type Mutate = (
  path: string,
  method: string,
  body?: unknown,
) => Promise<boolean>;
export type Control = (command: Action) => Promise<boolean>;

export function uploadFile(
  file: File,
  progress: (percent: number) => void,
  signal: AbortSignal,
) {
  return new Promise<Media>((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    const form = new FormData();
    form.append("files", file);
    xhr.open("POST", "/api/media");
    xhr.setRequestHeader("X-Stillframe", "1");
    xhr.responseType = "json";
    xhr.upload.onprogress = (event) => {
      if (event.lengthComputable)
        progress(Math.round((100 * event.loaded) / event.total));
    };
    xhr.onload = () => {
      if (xhr.status === 201) resolve(xhr.response.media[0]);
      else
        reject(
          new ApiError(
            xhr.status,
            xhr.response?.error ?? "Could not import file.",
          ),
        );
    };
    xhr.onerror = () => reject(new Error("Check your Wi-Fi and try again."));
    xhr.onabort = () => reject(new Error("Upload canceled."));
    signal.addEventListener("abort", () => xhr.abort(), { once: true });
    xhr.send(form);
  });
}
