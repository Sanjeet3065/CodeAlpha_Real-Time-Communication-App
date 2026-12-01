/**
 * Shared FormData XHR upload executor with real-time progress reporting
 * and leak-free AbortSignal cancellation cleanup.
 */

export interface ExecuteUploadXhrOptions {
  method: 'POST' | 'PUT';
  url: string;
  formData: FormData;
  withCredentials?: boolean;
  headers?: Record<string, string>;
  onProgress?: (percent: number) => void;
  abortSignal?: AbortSignal;
}

export interface UploadXhrResult {
  status: number;
  responseText: string;
}

export const XHR_NETWORK_ERROR_CODE = 'XHR_NETWORK_ERROR';

export function executeUploadXhr({
  method,
  url,
  formData,
  withCredentials = false,
  headers,
  onProgress,
  abortSignal,
}: ExecuteUploadXhrOptions): Promise<UploadXhrResult> {
  return new Promise((resolve, reject) => {
    if (abortSignal?.aborted) {
      reject(new Error('Upload aborted by user.'));
      return;
    }

    const xhr = new XMLHttpRequest();
    let settled = false;

    const cleanup = () => {
      if (abortSignal) {
        abortSignal.removeEventListener('abort', handleAbort);
      }
    };

    const fail = (err: unknown) => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(err);
    };

    const handleAbort = () => {
      if (settled) return;
      xhr.abort();
      fail(new Error('Upload aborted by user.'));
    };

    if (abortSignal) {
      abortSignal.addEventListener('abort', handleAbort, { once: true });
    }

    xhr.upload.onprogress = (event) => {
      if (event.lengthComputable && onProgress) {
        const percent = Math.min(100, Math.round((event.loaded / event.total) * 100));
        onProgress(percent);
      }
    };

    xhr.onload = () => {
      if (settled) return;
      settled = true;
      cleanup();
      resolve({
        status: xhr.status,
        responseText: xhr.responseText || '',
      });
    };

    xhr.onerror = () => {
      fail(new Error(XHR_NETWORK_ERROR_CODE));
    };

    xhr.onabort = () => {
      fail(new Error('Upload aborted by user.'));
    };

    xhr.open(method, url, true);
    xhr.withCredentials = withCredentials;

    if (headers) {
      for (const [key, value] of Object.entries(headers)) {
        xhr.setRequestHeader(key, value);
      }
    }

    xhr.send(formData);
  });
}
