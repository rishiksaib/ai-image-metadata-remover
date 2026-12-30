import source from './delicate-arch.jpg'
import demo from './ai-tags-demo.png'
import { strip } from './metadata.js'

async function loadFile(url, name, type) {
  const response = await fetch(url)
  if (!response.ok) throw Error('Sample unavailable')
  return new File([await response.blob()], name, { type })
}

// Fetch both bundled examples once so the comparison also works offline.
export async function loadSample() {
  const [file, example] = await Promise.all([
    loadFile(source, 'delicate-arch.jpg', 'image/jpeg'),
    loadFile(demo, 'ai-tags-demo.png', 'image/png'),
  ])
  const scan = strip(await file.arrayBuffer())
  if (strip(await scan.blob.arrayBuffer()).tags.length) throw Error('Could not verify sample.')
  return {
    file, example, scan,
    original: URL.createObjectURL(file),
    cleaned: URL.createObjectURL(scan.blob),
  }
}
