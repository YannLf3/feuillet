import { AppError } from './errors.js';

const SIZE = 256;

/**
 * Recadre une photo en carré et la compresse en WebP dans le navigateur.
 * Effet voulu : les métadonnées de l'original (position GPS, appareil) ne sont jamais envoyées.
 * @param {File} file - Image choisie.
 * @returns {Promise<Blob>} WebP de 256 × 256 pixels, toujours très inférieur à 300 Ko.
 * @throws {AppError} Si le fichier est illisible ou si le navigateur ne sait pas écrire le WebP.
 */
export const toSquareWebp = async (file) => {
  const bitmap = await createImageBitmap(file).catch(() => {
    throw new AppError('Cette image est illisible. Choisissez un fichier JPEG, PNG ou WebP.');
  });
  const side = Math.min(bitmap.width, bitmap.height);
  const canvas = Object.assign(document.createElement('canvas'), { width: SIZE, height: SIZE });
  canvas.getContext('2d').drawImage(
    bitmap, (bitmap.width - side) / 2, (bitmap.height - side) / 2, side, side, 0, 0, SIZE, SIZE);
  bitmap.close();
  const blob = await new Promise((resolve) => { canvas.toBlob(resolve, 'image/webp', 0.85); });
  // Un navigateur sans encodeur WebP renvoie un PNG sans prévenir
  if (blob?.type !== 'image/webp') throw new AppError('Votre navigateur ne permet pas d’envoyer cette image. Essayez avec un autre.');
  return blob;
};
