export class ApiError extends Error {
  constructor(message: string, public status: number) { super(message); }
}

export async function api<T = any>(url: string, method = 'GET', body?: unknown, signal?: AbortSignal): Promise<T> {
  const form = body instanceof FormData;
  let res: Response;
  try {
    res = await fetch(`/api${url}`, {
      method,
      signal,
      keepalive: method === 'POST' && url.endsWith('/view'),
      headers: { 'x-vibe': '1', ...(body && !form ? { 'content-type': 'application/json' } : {}) },
      body: form ? body : body ? JSON.stringify(body) : undefined,
    });
  } catch (e) {
    if (signal?.aborted) throw e;
    throw new ApiError('Нет связи с сервером. Проверьте интернет', 0);
  }
  let data: any;
  try {
    data = await res.json();
  } catch (e) {
    // Отмена или обрыв во время чтения ответа — это ошибка, а не пустые данные
    if (signal?.aborted) throw e;
    throw new ApiError('Не удалось получить ответ сервера', res.status);
  }
  if (!res.ok) throw new ApiError(data.error ?? 'Что-то пошло не так', res.status);
  return data;
}

/** Загрузка с индикатором прогресса (fetch этого не умеет). */
export function uploadForm<T>(url: string, form: FormData, onProgress: (p: number) => void) {
  const xhr = new XMLHttpRequest();
  const promise = new Promise<T>((resolve, reject) => {
    xhr.open('POST', `/api${url}`);
    xhr.setRequestHeader('x-vibe', '1');
    xhr.upload.onprogress = (e) => e.lengthComputable && onProgress(e.loaded / e.total);
    xhr.onload = () => {
      let data: any = {};
      try { data = JSON.parse(xhr.responseText); } catch { /* не JSON */ }
      if (xhr.status < 300) resolve(data);
      else reject(new ApiError(data.error ?? 'Не удалось загрузить файл', xhr.status));
    };
    xhr.onerror = () => reject(new ApiError('Загрузка прервана. Проверьте интернет', 0));
    xhr.onabort = () => reject(new ApiError('Загрузка отменена', 0));
    xhr.send(form);
  });
  return { promise, abort: () => xhr.abort() };
}
