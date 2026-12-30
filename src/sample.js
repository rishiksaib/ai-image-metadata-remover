import source from './delicate-arch.jpg'
import { strip } from './metadata.js'

// Keep the full-size demonstration JPEG out of the main JavaScript bundle.
// Both views are local object URLs once the page has finished loading.
export async function loadSample() {
  const response = await fetch(source)
  if (!response.ok) throw Error('Sample unavailable')
  const file = new File([await response.blob()], 'delicate-arch.jpg', { type: 'image/jpeg' })
  const { blob } = strip(await file.arrayBuffer())
  if (strip(await blob.arrayBuffer()).tags.length) throw Error('Could not verify sample.')
  return {
    file,
    original: URL.createObjectURL(file),
    cleaned: URL.createObjectURL(blob),
  }
}
