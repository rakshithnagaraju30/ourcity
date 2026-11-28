const MAX_EDGE = 1280
const QUALITY = 0.6

export function isHeic(file) {
  const type = (file.type || '').toLowerCase()
  return type === 'image/heic' || type === 'image/heif' || /\.(heic|heif)$/i.test(file.name)
}

async function decode(file) {
  if ('createImageBitmap' in window) {
    try {
      return await createImageBitmap(file, { imageOrientation: 'from-image' })
    } catch {
      // fall through to <img> decoding
    }
  }
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file)
    const img = new Image()
    img.onload = () => {
      URL.revokeObjectURL(url)
      resolve(img)
    }
    img.onerror = () => {
      URL.revokeObjectURL(url)
      reject(new Error('Could not decode image'))
    }
    img.src = url
  })
}

function toBlob(canvas, type) {
  return new Promise((resolve) => canvas.toBlob(resolve, type, QUALITY))
}

// Returns { blob, type, ext }. Never returns the original camera file,
// except HEIC/HEIF, which browsers cannot reliably decode and are uploaded as-is.
export async function compressImage(file, { maxEdge = MAX_EDGE } = {}) {
  if (isHeic(file)) {
    const type = file.type || (/\.heif$/i.test(file.name) ? 'image/heif' : 'image/heic')
    return { blob: file, type, ext: type === 'image/heif' ? 'heif' : 'heic' }
  }

  const image = await decode(file)
  const scale = Math.min(1, maxEdge / Math.max(image.width, image.height))
  const canvas = document.createElement('canvas')
  canvas.width = Math.round(image.width * scale)
  canvas.height = Math.round(image.height * scale)
  canvas.getContext('2d').drawImage(image, 0, 0, canvas.width, canvas.height)
  image.close?.()

  const webp = await toBlob(canvas, 'image/webp')
  if (webp && webp.type === 'image/webp') return { blob: webp, type: 'image/webp', ext: 'webp' }

  // Browsers without WebP encoding silently return PNG; use JPEG instead.
  const jpeg = await toBlob(canvas, 'image/jpeg')
  if (!jpeg) throw new Error('Could not compress image')
  return { blob: jpeg, type: 'image/jpeg', ext: 'jpg' }
}
