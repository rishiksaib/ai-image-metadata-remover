import './style.css'
import { ArrowUpRight, Download, LockKeyhole, Moon, Plus, Sun, X, createElement } from 'lucide'
import { loadCameraPhoto, loadSample } from './sample.js'
import { zipSync } from 'fflate'
import { strip } from './metadata.js'

const $ = selector => document.querySelector(selector)
const icons = { ArrowUpRight, Download, LockKeyhole, Plus, X }
const icon = shape => createElement(shape, { 'aria-hidden': true })
for (const root of [document, $('#row').content]) {
  root.querySelectorAll('[data-icon]').forEach(node => node.replaceWith(icon(icons[node.dataset.icon])))
}
function theme(dark) {
  document.documentElement.classList.toggle('dark', dark)
  $('#theme').replaceChildren(icon(dark ? Sun : Moon))
  $('#theme').setAttribute('aria-label', dark ? 'Use light theme' : 'Use dark theme')
}
theme(matchMedia('(prefers-color-scheme: dark)').matches)
$('#theme').onclick = () => theme(!document.documentElement.classList.contains('dark'))

const aiLabel = scan => scan.ai.join(', ') || 'None detected'
const credentialLabel = scan => scan.credentials ? 'C2PA detected' : 'None detected'
const size = n => n >= 1e6 ? (n / 1e6).toFixed(2) + ' MB' : Math.ceil(n / 1000) + ' KB'
let sample, cameraPhoto
function showSample(cleaned) {
  const view = cleaned ? sample.cleaned : sample.original
  const original = sample.original.scan
  $('#photo').src = view.url
  $('#sample-ai').textContent = view.scan.ai.length ? 'Detected' : original.ai.length ? 'Removed' : 'None detected'
  $('#sample-credentials').textContent = view.scan.credentials ? 'C2PA detected' : original.credentials ? 'Removed' : 'None detected'
  $('#sample-size').textContent = size(view.size)
  $('#fields').hidden = false
  $('#before').setAttribute('aria-pressed', String(!cleaned))
  $('#after').setAttribute('aria-pressed', String(cleaned))
}

const results = new Map()
let busy = false

// The secondary photo should never delay or block the main comparison.
loadCameraPhoto().then(photo => {
  cameraPhoto = photo
}).catch(() => {
  cameraPhoto = null
  $('#sample').textContent = 'Try this image'
}).finally(() => {
  $('#sample').disabled = busy || !sample || cameraPhoto === undefined
})

loadSample().then(data => {
  sample = data
  showSample(false)
  $('#before').onclick = () => showSample(false)
  $('#after').onclick = () => showSample(true)
  $('#before').disabled = $('#after').disabled = false
  $('#sample').disabled = busy || cameraPhoto === undefined
  $('#sample').onclick = () => processFiles([sample.file, cameraPhoto].filter(Boolean))
}).catch(() => {
  $('#demo').hidden = true
})

function refresh() {
  const any = !!$('#list').children.length
  $('#results').hidden = !any
  $('#demo-note').hidden = !$('#list .demo-file')
  document.body.classList.toggle('has-results', any)
  $('#pick span').textContent = any ? 'Add images' : 'Choose images'
  $('#sample').disabled = busy || !sample || cameraPhoto === undefined
  $('#zip').disabled = busy || !results.size
  for (const button of document.querySelectorAll('#pick,#clear,.remove')) button.disabled = busy
  if (!busy) $('#status').textContent = ''
}

async function oriented({ blob, orientation }) {
  // Decode the stripped bytes so the browser cannot also apply EXIF.
  // Browser support for WebP orientation in particular is inconsistent.
  const bitmap = await createImageBitmap(blob)
  const { width: w, height: h } = bitmap
  const transforms = {
    2: [-1, 0, 0, 1, w, 0],
    3: [-1, 0, 0, -1, w, h],
    4: [1, 0, 0, -1, 0, h],
    5: [0, 1, 1, 0, 0, 0],
    6: [0, 1, -1, 0, h, 0],
    7: [0, -1, -1, 0, h, w],
    8: [0, -1, 1, 0, 0, w],
  }
  const canvas = document.createElement('canvas')
  canvas.width = orientation >= 5 ? h : w
  canvas.height = orientation >= 5 ? w : h
  try {
    const context = canvas.getContext('2d')
    context.setTransform(...transforms[orientation])
    context.drawImage(bitmap, 0, 0)
    const rendered = await new Promise(resolve => canvas.toBlob(resolve, blob.type, 0.98))
    if (!rendered) throw Error('Unable to render this image.')
    return strip(await rendered.arrayBuffer()).blob
  } finally {
    bitmap.close()
    canvas.width = 0
  }
}

async function clean(file, row) {
  if (file.size > 25e6) throw Error('File exceeds 25 MB.')
  const original = strip(await file.arrayBuffer())
  const blob = original.rotate ? await oriented(original) : original.blob
  const after = strip(await blob.arrayBuffer())
  if (after.tags.length) throw Error('Could not verify this file.')
  const preview = row.querySelector('img')
  const url = URL.createObjectURL(blob)
  preview.src = url
  try {
    await preview.decode()
  } catch {
    URL.revokeObjectURL(url)
    throw Error('Cannot decode this image.')
  }
  const base = file.name.replace(/\.[^.]*$/, '').replace(/[<>:"/\\|?*\x00-\x1f]/g, '_').slice(0, 120) || 'image'
  const ext = blob.type === 'image/jpeg' ? 'jpg' : blob.type.split('/')[1]
  const existing = new Set([...results.values()].map(item => item.name.toLowerCase()))
  let name = base + '-clean.' + ext
  for (let i = 2; existing.has(name.toLowerCase()); i++) name = base + '-clean-' + i + '.' + ext
  const link = row.querySelector('a')
  link.download = name
  link.href = url
  row.querySelector('small').textContent = [size(file.size) + ' → ' + size(blob.size), ext.toUpperCase(),
    preview.naturalWidth + ' × ' + preview.naturalHeight, original.rotate && 'Re-encoded for orientation'].filter(Boolean).join(' · ')
  if (file === sample?.file) row.classList.add('demo-file')
  row.querySelector('.ai').textContent = aiLabel(original)
  row.querySelector('.credentials').textContent = credentialLabel(original)
  row.querySelector('.other').textContent = original.other.join(', ') || 'None detected'
  row.querySelector('.cleaned').textContent = original.tags.length ? 'Removed all detected fields' : 'No fields to remove'
  link.setAttribute('aria-label', 'Download ' + name)
  results.set(row, { name, blob, url })
}

function remove(row) {
  if (results.has(row)) URL.revokeObjectURL(results.get(row).url)
  results.delete(row)
  row.remove()
  refresh()
}

async function processFiles(files) {
  if (busy || !files.length) return
  if (files.reduce((sum, file) => sum + file.size, 0) +
      [...results.values()].reduce((sum, item) => sum + item.blob.size, 0) > 100e6) {
    $('#status').textContent = 'Use batches under 100 MB. Clear previous results to free space.'
    return
  }
  busy = true
  refresh()
  try {
    for (const [index, file] of files.entries()) {
      $('#status').textContent = 'Cleaning image ' + (index + 1) + ' of ' + files.length + '…'
      const row = document.importNode($('#row').content.firstElementChild, true)
      row.querySelector('h3').textContent = file.name
      row.querySelector('.remove').setAttribute('aria-label', 'Remove ' + file.name)
      row.querySelector('.remove').onclick = () => remove(row)
      try {
        await clean(file, row)
      } catch (error) {
        row.classList.add('failed')
        row.querySelectorAll('img,.compare,a').forEach(node => node.remove())
        row.querySelector('small').className = 'error'
        row.querySelector('small').textContent = error instanceof RangeError ? 'Damaged or unsupported image.' : error.message
      }
      $('#list').append(row)
      refresh()
    }
  } finally {
    busy = false
    refresh()
  }
}

$('#pick').onclick = () => $('#files').click()
$('#files').onchange = event => {
  processFiles([...event.target.files])
  event.target.value = ''
}
$('#clear').onclick = () => {
  for (const row of [...$('#list').children]) remove(row)
  $('#pick').focus()
}

const drag = $('#drag')
document.addEventListener('dragover', event => {
  if (!event.dataTransfer.types.includes('Files')) return
  event.preventDefault()
  if (!busy) drag.hidden = false
})
document.addEventListener('dragleave', event => {
  if (!event.relatedTarget) drag.hidden = true
})
document.addEventListener('drop', event => {
  event.preventDefault()
  drag.hidden = true
  processFiles([...event.dataTransfer.files])
})
window.addEventListener('blur', () => { drag.hidden = true })

$('#zip').onclick = async () => {
  busy = true
  refresh()
  $('#status').textContent = 'Preparing ZIP…'
  try {
    const files = Object.create(null)
    for (const { name, blob } of results.values()) files[name] = new Uint8Array(await blob.arrayBuffer())
    const link = document.createElement('a')
    link.download = 'clean-images.zip'
    link.href = URL.createObjectURL(new Blob([zipSync(files, { level: 0 })], { type: 'application/zip' }))
    link.click()
    setTimeout(() => URL.revokeObjectURL(link.href), 30000)
  } catch {
    alert('Could not create ZIP. Try downloading individual images.')
  } finally {
    busy = false
    refresh()
  }
}
