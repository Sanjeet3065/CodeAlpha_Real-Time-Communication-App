/**
 * CONNECTLY — Phase 13 File Sharing REST API Client
 */

import { fetchWithAuth, authStorage, ApiError } from './authApi.ts';
import { sanitizeDownloadFilename } from '../utils/filename.ts';
import { executeUploadXhr, XHR_NETWORK_ERROR_CODE } from '../utils/uploadXhr.ts';
import type {
  SharedFile,
  ListMeetingFilesQuery,
  ListMeetingFilesResponse,
  PresignedUploadInitResponse,
} from '@/types/files';
import type { ISharedFileItem } from '@/types/dashboard';

const API_BASE_URL = (import.meta.env?.VITE_API_BASE_URL as string) || '/api/v1';

async function parseFileResponse<T>(res: Response): Promise<T> {
  const body = await res.json().catch(() => null);
  if (!res.ok) {
    throw new ApiError({
      status: body?.status || res.status,
      code: body?.code || 'FILE_API_ERROR',
      message: body?.message || `Request failed with status ${res.status}`,
      errors: body?.errors,
      timestamp: body?.timestamp || new Date().toISOString(),
    });
  }
  return (body?.data ?? body) as T;
}

async function saveDownloadedBlobResponse(res: Response, filename: string): Promise<void> {
  const safeFilename = sanitizeDownloadFilename(filename);
  const blob = await res.blob();
  const downloadUrl = window.URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = downloadUrl;
  anchor.download = safeFilename;
  anchor.rel = 'noopener noreferrer';
  document.body.appendChild(anchor);
  anchor.click();
  document.body.removeChild(anchor);
  window.setTimeout(() => {
    window.URL.revokeObjectURL(downloadUrl);
  }, 10_000);
}

export const fileApi = {
  /**
   * Fetch paginated list of shared files in an active meeting room
   */
  async listMeetingFiles(
    meetingCode: string,
    query: ListMeetingFilesQuery = {}
  ): Promise<ListMeetingFilesResponse> {
    const encoded = encodeURIComponent(meetingCode);
    const params = new URLSearchParams();
    if (query.limit) params.set('limit', String(query.limit));
    if (query.before) params.set('before', query.before);
    if (query.search) params.set('search', query.search);

    const queryString = params.toString() ? `?${params.toString()}` : '';
    const res = await fetchWithAuth(`${API_BASE_URL}/meetings/${encoded}/files${queryString}`, {
      method: 'GET',
    });
    return parseFileResponse<ListMeetingFilesResponse>(res);
  },

  /**
   * Initializes a presigned upload for direct client-to-storage uploads (DEF-13-15)
   */
  async initPresignedUpload(
    meetingCode: string,
    input: { filename: string; mimeType: string; sizeBytes: number },
    abortSignal?: AbortSignal
  ): Promise<PresignedUploadInitResponse> {
    const encoded = encodeURIComponent(meetingCode);
    const res = await fetchWithAuth(`${API_BASE_URL}/meetings/${encoded}/files/init-upload`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(input),
      ...(abortSignal ? { signal: abortSignal } : {}),
    });
    return parseFileResponse<PresignedUploadInitResponse>(res);
  },

  /**
   * Completes a presigned upload after storage receipt and triggers server validation (DEF-13-15)
   */
  async completePresignedUpload(
    meetingCode: string,
    fileId: string,
    input?: { checksumSha256?: string },
    abortSignal?: AbortSignal
  ): Promise<SharedFile> {
    const encoded = encodeURIComponent(meetingCode);
    const encodedId = encodeURIComponent(fileId);
    const res = await fetchWithAuth(
      `${API_BASE_URL}/meetings/${encoded}/files/${encodedId}/complete`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(input || {}),
        ...(abortSignal ? { signal: abortSignal } : {}),
      }
    );
    return parseFileResponse<SharedFile>(res);
  },

  /**
   * Direct Presigned POST upload flow to private S3/storage boundary (DEF-13-15).
   * 1. Requests signed POST policy conditions from backend (/init-upload)
   * 2. Appends signed fields and streams multipart body directly to storage URL
   * 3. Triggers authenticated server completion and authoritative validation (/complete)
   */
  async uploadMeetingFilePresigned(
    meetingCode: string,
    file: File,
    onProgress?: (percent: number) => void,
    abortSignal?: AbortSignal
  ): Promise<SharedFile> {
    if (abortSignal?.aborted) {
      throw new Error('Upload aborted by user.');
    }

    // 1. Initialize presigned upload
    const initRes = await this.initPresignedUpload(
      meetingCode,
      {
        filename: file.name,
        mimeType: file.type || 'application/octet-stream',
        sizeBytes: file.size,
      },
      abortSignal
    );

    const method = (initRes.method || 'POST').toUpperCase();
    if (method !== 'POST' && method !== 'PUT') {
      throw new ApiError({
        status: 400,
        code: 'INVALID_UPLOAD_METHOD',
        message: 'Unsupported upload HTTP method.',
        timestamp: new Date().toISOString(),
      });
    }

    let isSafeUploadUrl = false;
    try {
      const baseOrigin =
        typeof window !== 'undefined' && window.location?.origin
          ? window.location.origin
          : undefined;
      const parsedUploadUrl = baseOrigin
        ? new URL(initRes.uploadUrl, baseOrigin)
        : new URL(initRes.uploadUrl);
      const requireHttps =
        typeof window !== 'undefined' && window.location?.protocol === 'https:';
      isSafeUploadUrl = requireHttps
        ? parsedUploadUrl.protocol === 'https:'
        : parsedUploadUrl.protocol === 'https:' || parsedUploadUrl.protocol === 'http:';
    } catch {
      isSafeUploadUrl = false;
    }
    if (!isSafeUploadUrl) {
      throw new ApiError({
        status: 400,
        code: 'INVALID_UPLOAD_URL',
        message: 'Blocked unsafe storage upload URL.',
        timestamp: new Date().toISOString(),
      });
    }

    const formData = new FormData();
    // Important: signed fields must precede file field for S3 POST policies
    if (initRes.fields) {
      for (const [key, value] of Object.entries(initRes.fields)) {
        formData.append(key, value);
      }
    }
    // Supabase Storage signed upload URLs expect PUT FormData with an unnamed binary field (''),
    // whereas S3 Presigned POST expects POST FormData with field name 'file'.
    const fileFieldName =
      method === 'PUT' && initRes.uploadUrl.includes('/object/upload/sign/') ? '' : 'file';
    formData.append(fileFieldName, file);

    // 2. Perform direct POST/PUT to storage URL with signed policy fields
    let xhrRes;
    try {
      xhrRes = await executeUploadXhr({
        method,
        url: initRes.uploadUrl,
        formData,
        onProgress,
        abortSignal,
      });
    } catch (err) {
      if (err instanceof Error && err.message === XHR_NETWORK_ERROR_CODE) {
        throw new ApiError({
          status: 0,
          code: 'STORAGE_NETWORK_ERROR',
          message: 'Network error during direct storage upload.',
          timestamp: new Date().toISOString(),
        });
      }
      throw err;
    }

    if (xhrRes.status < 200 || xhrRes.status >= 300) {
      throw new ApiError({
        status: xhrRes.status,
        code: 'STORAGE_UPLOAD_REJECTED',
        message: `Storage upload rejected with status ${xhrRes.status}.`,
        timestamp: new Date().toISOString(),
      });
    }

    if (abortSignal?.aborted) {
      throw new Error('Upload aborted by user.');
    }

    // 3. Complete and finalize upload on backend
    return this.completePresignedUpload(meetingCode, initRes.fileId, undefined, abortSignal);
  },

  /**
   * Direct multipart upload with real-time XHR progress tracking and abort support
   */
  async uploadMeetingFileDirect(
    meetingCode: string,
    file: File,
    onProgress?: (percent: number) => void,
    abortSignal?: AbortSignal
  ): Promise<SharedFile> {
    const encoded = encodeURIComponent(meetingCode);
    const url = `${API_BASE_URL}/meetings/${encoded}/files/upload`;
    const headers: Record<string, string> = {
      'X-Requested-With': 'XMLHttpRequest',
      'X-CSRF-Protection': '1',
    };
    const token = authStorage.getAccessToken();
    if (token) {
      headers['Authorization'] = `Bearer ${token}`;
    }

    const formData = new FormData();
    formData.append('file', file);

    let xhrRes;
    try {
      xhrRes = await executeUploadXhr({
        method: 'POST',
        url,
        formData,
        withCredentials: true,
        headers,
        onProgress,
        abortSignal,
      });
    } catch (err) {
      if (err instanceof Error && err.message === XHR_NETWORK_ERROR_CODE) {
        throw new ApiError({
          status: 0,
          code: 'NETWORK_ERROR',
          message: 'Network error during file upload.',
          timestamp: new Date().toISOString(),
        });
      }
      throw err;
    }

    try {
      const data = JSON.parse(xhrRes.responseText || '{}');
      if (xhrRes.status >= 200 && xhrRes.status < 300) {
        return (data.data || data) as SharedFile;
      }
      throw new ApiError({
        status: data.status || xhrRes.status,
        code: data.code || 'UPLOAD_FAILED',
        message: data.message || `Upload failed with status ${xhrRes.status}`,
        timestamp: data.timestamp || new Date().toISOString(),
      });
    } catch (err) {
      if (err instanceof ApiError) {
        throw err;
      }
      throw new ApiError({
        status: xhrRes.status,
        code: 'PARSE_ERROR',
        message: 'Failed to parse upload response.',
        timestamp: new Date().toISOString(),
      });
    }
  },

  /**
   * Securely download a meeting file and trigger browser save
   */
  async downloadMeetingFile(
    meetingCode: string,
    fileId: string,
    filename: string
  ): Promise<void> {
    const encodedCode = encodeURIComponent(meetingCode);
    const encodedId = encodeURIComponent(fileId);
    const url = `${API_BASE_URL}/meetings/${encodedCode}/files/${encodedId}/download`;

    const res = await fetchWithAuth(url, {
      method: 'GET',
    });

    if (!res.ok) {
      throw await parseFileResponse(res);
    }

    await saveDownloadedBlobResponse(res, filename);
  },

  /**
   * Securely download a previously saved file from the user's Downloads hub
   * (works even after the original meeting has ended or expired).
   */
  async downloadUserSharedFile(fileId: string, filename: string): Promise<void> {
    const encodedId = encodeURIComponent(fileId);
    const url = `${API_BASE_URL}/users/me/shared-files/${encodedId}/download`;

    const res = await fetchWithAuth(url, {
      method: 'GET',
    });

    if (!res.ok) {
      throw await parseFileResponse(res);
    }

    await saveDownloadedBlobResponse(res, filename);
  },

  /**
   * Delete a shared file (uploader or host/co-host)
   */
  async deleteMeetingFile(
    meetingCode: string,
    fileId: string
  ): Promise<{ success: boolean; fileId: string }> {
    const encodedCode = encodeURIComponent(meetingCode);
    const encodedId = encodeURIComponent(fileId);
    const res = await fetchWithAuth(`${API_BASE_URL}/meetings/${encodedCode}/files/${encodedId}`, {
      method: 'DELETE',
    });
    return parseFileResponse<{ success: boolean; fileId: string }>(res);
  },

  /**
   * Fetch all files shared across meetings attended by the authenticated user.
   * Directly integrates with the Dashboard Downloads page and widgets!
   */
  async getUserSharedFiles(): Promise<ISharedFileItem[]> {
    const res = await fetchWithAuth(`${API_BASE_URL}/users/me/shared-files`, {
      method: 'GET',
    });
    const parsed = await parseFileResponse<{ files: ISharedFileItem[] }>(res);
    return parsed.files || [];
  },

  /**
   * Remove a saved file from the authenticated user's Downloads list.
   */
  async removeUserSharedFile(fileId: string): Promise<{ success: boolean; fileId: string }> {
    const encodedId = encodeURIComponent(fileId);
    const res = await fetchWithAuth(`${API_BASE_URL}/users/me/shared-files/${encodedId}`, {
      method: 'DELETE',
    });
    return parseFileResponse<{ success: boolean; fileId: string }>(res);
  },
};
