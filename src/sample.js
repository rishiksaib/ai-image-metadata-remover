import generated from './alpine-drive.png'
import camera from './delicate-arch.jpg'
import { strip } from './metadata.js'

async function loadFile(url, name, type) {
  const response = await fetch(url)
  if (!response.ok) throw Error('Sample unavailable')
  return new File([await response.blob()], name, { type })
}

// The sample goes through the same local cleaner as user files. Only ship
// the original PNG and build the second view in memory, even when offline.
export async function loadSample() {
  const file = await loadFile(generated, 'alpine-drive.png', 'image/png')
  const original = strip(await file.arrayBuffer())
  const cleaned = strip(await original.blob.arrayBuffer())
  if (cleaned.tags.length) throw Error('Could not verify sample.')
  return {
    file,
    original: { url: URL.createObjectURL(file), scan: original, size: file.size },
    cleaned: { url: URL.createObjectURL(original.blob), scan: cleaned, size: original.blob.size },
  }
}

export function loadCameraPhoto() {
  return loadFile(camera, 'delicate-arch.jpg', 'image/jpeg')
}
