import { supabase } from './supabase';

export const MEDIA_BUCKET = 'expensa-media';
export const MAX_MEDIA_BYTES = 5 * 1024 * 1024; // 5 MB
export const ALLOWED_MEDIA_MIMES = new Set(['image/jpeg', 'image/jpg', 'image/png', 'image/webp']);

export function validateMediaFile(
  file: Pick<File, 'type' | 'size'> & { name?: string },
): string | null {
  const mime = (file.type || '').toLowerCase();
  if (!ALLOWED_MEDIA_MIMES.has(mime)) {
    return 'Unsupported image format. Please choose a JPG, PNG, or WebP file.';
  }
  if (!file.size || file.size <= 0) {
    return 'The selected image file is empty.';
  }
  if (file.size > MAX_MEDIA_BYTES) {
    return 'Image exceeds the 5 MB size limit.';
  }
  return null;
}

export function fileToDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') resolve(reader.result);
      else reject(new Error('Could not read image file.'));
    };
    reader.onerror = () => reject(new Error('Could not read image file.'));
    reader.readAsDataURL(file);
  });
}

function extFromMime(mime: string): string {
  const m = mime.toLowerCase();
  if (m === 'image/png') return 'png';
  if (m === 'image/webp') return 'webp';
  return 'jpg';
}

export function extractStoragePath(urlOrPath: string): string | null {
  if (!urlOrPath || urlOrPath.startsWith('data:')) return null;
  const marker = `/${MEDIA_BUCKET}/`;
  const idx = urlOrPath.indexOf(marker);
  if (idx >= 0) {
    return urlOrPath.slice(idx + marker.length).split('?')[0];
  }
  if (!urlOrPath.includes('://')) return urlOrPath;
  return null;
}

export function storageValueForMedia(urlOrPath?: string | null): string | null | undefined {
  if (urlOrPath === null) return null;
  if (!urlOrPath) return undefined;
  return extractStoragePath(urlOrPath) ?? urlOrPath;
}

export async function resolveUserMediaUrl(urlOrPath?: string): Promise<string | undefined> {
  if (!urlOrPath || !supabase) return urlOrPath;
  const path = extractStoragePath(urlOrPath);
  if (!path) return urlOrPath;
  const { data, error } = await supabase.storage.from(MEDIA_BUCKET).createSignedUrl(path, 24 * 60 * 60);
  if (error || !data?.signedUrl) throw new Error(error?.message ?? 'Could not load private image.');
  return data.signedUrl;
}

export async function uploadUserMedia(params: {
  userId: string;
  folder: 'avatars' | 'goals';
  entityId: string;
  file: File;
}): Promise<{ url?: string; path?: string; error?: string }> {
  const validationError = validateMediaFile(params.file);
  if (validationError) return { error: validationError };

  if (!supabase) {
    try {
      const dataUrl = await fileToDataUrl(params.file);
      return { url: dataUrl };
    } catch (err) {
      return { error: err instanceof Error ? err.message : 'Failed to read image.' };
    }
  }

  const ext = extFromMime(params.file.type);
  const id = typeof crypto !== 'undefined' && 'randomUUID' in crypto
    ? crypto.randomUUID()
    : 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
        const r = (Math.random() * 16) | 0;
        return (c === 'x' ? r : (r & 0x3) | 0x8).toString(16);
      });
  const path = `${params.userId}/${params.folder}/${params.entityId}-${id}.${ext}`;

  try {
    const { error: uploadErr } = await supabase.storage
      .from(MEDIA_BUCKET)
      .upload(path, params.file, {
        contentType: params.file.type,
        upsert: true,
      });

    if (uploadErr) {
      return { error: uploadErr.message };
    }

    const { data: signed, error: signErr } = await supabase.storage
      .from(MEDIA_BUCKET)
      .createSignedUrl(path, 24 * 60 * 60);
    if (signErr || !signed?.signedUrl) {
      await supabase.storage.from(MEDIA_BUCKET).remove([path]);
      return { error: signErr?.message ?? 'Could not create a private image link.' };
    }
    return { url: signed.signedUrl, path };
  } catch (err) {
    return { error: err instanceof Error ? err.message : 'Image upload failed.' };
  }
}

export async function deleteUserMedia(urlOrPath?: string): Promise<void> {
  if (!supabase || !urlOrPath) return;
  const path = extractStoragePath(urlOrPath);
  if (!path) return;
  try {
    await supabase.storage.from(MEDIA_BUCKET).remove([path]);
  } catch {
    // non-fatal cleanup
  }
}
