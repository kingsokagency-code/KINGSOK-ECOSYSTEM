/**
 * Client-side Flyer / Image & Video Processor for WhatsApp Scheduling
 * - Compresses large flyer images cleanly via canvas so they stay crisp & fast.
 * - Reads MP4/MOV/WebM videos up to 15 MB (WhatsApp's media limit).
 */

import { MediaAttachment } from './types';

const MAX_DIMENSION = 1440;
const JPEG_QUALITY = 0.85;
const MAX_VIDEO_BYTES = 15 * 1024 * 1024; // 15 MB

export async function fileToMediaAttachment(file: File): Promise<MediaAttachment> {
  const id =
    typeof crypto !== 'undefined' && crypto.randomUUID
      ? crypto.randomUUID()
      : `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;

  const isVideo = file.type.startsWith('video/');
  if (isVideo && file.size > MAX_VIDEO_BYTES) {
    throw new Error(
      `"${file.name}" is ${(file.size / (1024 * 1024)).toFixed(1)} MB. WhatsApp videos must be 15 MB or smaller.`
    );
  }

  const dataUrl = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(new Error(`Failed to read ${file.name}`));
    reader.readAsDataURL(file);
  });

  if (isVideo) {
    const [header, base64 = ''] = dataUrl.split(',');
    const mimeMatch = header.match(/data:([^;]+);base64/);
    const mimeType = mimeMatch?.[1] || file.type || 'video/mp4';
    return {
      id,
      name: file.name,
      mediaType: 'video',
      mimeType,
      dataBase64: base64,
      sizeBytes: file.size,
    };
  }

  // Optimize oversized images via canvas while preserving smaller/crisp files
  const optimizedDataUrl = await new Promise<string>((resolve) => {
    const img = new Image();
    img.onload = () => {
      const { width, height } = img;
      const needsResize = width > MAX_DIMENSION || height > MAX_DIMENSION || file.size > 650_000;
      if (!needsResize) {
        resolve(dataUrl);
        return;
      }

      const scale = Math.min(1, MAX_DIMENSION / Math.max(width, height));
      const targetW = Math.max(1, Math.round(width * scale));
      const targetH = Math.max(1, Math.round(height * scale));

      const canvas = document.createElement('canvas');
      canvas.width = targetW;
      canvas.height = targetH;
      const ctx = canvas.getContext('2d');
      if (!ctx) {
        resolve(dataUrl);
        return;
      }

      ctx.drawImage(img, 0, 0, targetW, targetH);
      const outputMime = file.type === 'image/png' && file.size < 400_000 ? 'image/png' : 'image/jpeg';
      resolve(canvas.toDataURL(outputMime, JPEG_QUALITY));
    };
    img.onerror = () => resolve(dataUrl);
    img.src = dataUrl;
  });

  const [header, base64 = ''] = optimizedDataUrl.split(',');
  const mimeMatch = header.match(/data:([^;]+);base64/);
  const mimeType = mimeMatch?.[1] || file.type || 'image/jpeg';
  const approxBytes = Math.round((base64.length * 3) / 4);

  return {
    id,
    name: file.name,
    mediaType: 'image',
    mimeType,
    dataBase64: base64,
    sizeBytes: approxBytes,
  };
}
