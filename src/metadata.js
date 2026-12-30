import { unzlibSync } from 'fflate'

// Walk the image container. Never search compressed pixels for metadata.
const ascii = new TextDecoder('latin1')
const utf8 = new TextDecoder()
const invalid = () => { throw Error('Damaged or unsupported image.') }
const animated = () => { throw Error('Please choose a still image. Animation is unsupported.') }

// Inspect only metadata fields. These labels describe what a file declares,
// never a conclusion about its pixels or the authenticity of a signature.
function inspectText(text, state) {
  if (/\/digitalsourcetype\/trainedAlgorithmicMedia\b/i.test(text)) {
    state.ai.add('AI generation label')
  }
  if (/\/digitalsourcetype\/compositeWithTrainedAlgorithmicMedia\b/i.test(text)) {
    state.ai.add('AI composite label')
  }
  if (/\b(?:AI[- ]generated|generated (?:by|with|using) (?:an? )?AI)\b/i.test(text)) {
    state.ai.add('AI generation mentioned')
  }
  if (/\b(?:Stable Diffusion|ComfyUI|Midjourney|DALL[· -]E[ -]?\d*|Adobe Firefly|NovelAI|InvokeAI)\b/i.test(text)) {
    state.ai.add('AI tool mentioned')
  }
  if (/\bNegative prompt:|Steps:\s*\d+,\s*Sampler:|["']class_type["']\s*:\s*["'](?:KSampler|CLIPTextEncode)/i.test(text)) {
    state.ai.add('AI prompt / settings')
  }
}

function inspectExif(bytes, state) {
  state.tags.add('EXIF')
  if (bytes.length < 8) return
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.length)
  const little = view.getUint16(0) === 0x4949
  const short = n => view.getUint16(n, little)
  const long = n => view.getUint32(n, little)
  if ((!little && short(0) !== 0x4d4d) || short(2) !== 42) return

  // Only follow the camera's EXIF subdirectory once. Optional text can be
  // malformed and still be removed by dropping the whole EXIF segment.
  const primary = long(4)
  let subdirectory
  let remainingText = 262144
  function readDirectory(start, root) {
    if (start + 2 > bytes.length) return
    const length = short(start)
    if (start + 2 + length * 12 > bytes.length) return
    for (let i = 0; i < length; i++) {
      const p = start + 2 + i * 12
      const tag = short(p)
      if (tag === 0x8825) state.tags.add('GPS location')
      if (tag === 0x010f || tag === 0x0110) state.tags.add('Camera')
      if (tag === 0x0132 || tag === 0x9003) state.tags.add('Date & time')
      if (root && tag === 0x0112 && short(p + 2) === 3 && long(p + 4) === 1) {
        const value = short(p + 8)
        if (value >= 1 && value <= 8) state.orientation = value
      }
      if (root && tag === 0x8769) subdirectory = long(p + 8)
      if (![0x010e, 0x0131, 0x9286, 0x9c9c, 0x02bc].includes(tag)) continue
      const count = long(p + 4)
      const offset = count <= 4 ? p + 8 : long(p + 8)
      if (!remainingText || offset + count > bytes.length) continue
      const size = Math.min(count, 65536, remainingText)
      remainingText -= size
      const text = ascii.decode(bytes.subarray(offset, offset + size)).replace(/\0/g, '').trim()
      if (!text || (tag === 0x9286 && /^(UNICODE|ASCII|JIS)$/i.test(text))) continue
      if (tag === 0x010e) state.tags.add('Image description')
      if (tag === 0x9286 || tag === 0x9c9c) state.tags.add('Comment')
      if (tag === 0x0131) state.tags.add('Software')
      if (tag === 0x02bc) state.tags.add('XMP')
      inspectText(text, state)
    }
  }
  readDirectory(primary, true)
  if (subdirectory && subdirectory !== primary) readDirectory(subdirectory, false)
}

const storeUUID = [0x63, 0x32, 0x70, 0x61, 0, 0x11, 0, 0x10, 0x80, 0, 0, 0xaa, 0, 0x38, 0x9b, 0x71]

function inspectManifest(data, state, type) {
  // JPEG APP11 can also hold unrelated JUMBF blocks. The C2PA manifest
  // store is identified by the UUID in the top-level description box.
  const offset = type === 'JUMBF' && data[0] === 0x4a && data[1] === 0x50 ? 8 : 0
  const header = ascii.decode(data.subarray(offset, offset + 64))
  const description = header.indexOf('jumd', 8)
  const isStore = header.slice(4, 8) === 'jumb' && description >= 0 &&
    storeUUID.every((byte, i) => data[offset + description + 4 + i] === byte)
  if (isStore || type === 'C2PA') {
    state.credentials = true
  } else if (!state.credentials) state.tags.add('JUMBF')
  if (state.credentials) {
    // A manifest may refer to an AI-created ingredient. Do not treat it
    // as a claim that the whole file was generated.
    const text = ascii.decode(data)
    if (/\/digitalsourcetype\/(?:compositeWithTrainedAlgorithmicMedia|trainedAlgorithmicMedia)\b/i.test(text)) {
      state.ai.add('AI source mentioned in C2PA')
    }
  }
}

// Compressed PNG text has a plain keyword. Limit inflation across the
// file and remove the whole chunk even if the optional text is unreadable.
function pngText(data, type, state) {
  const end = data.indexOf(0)
  if (end < 1 || end > 79) return ''
  const key = ascii.decode(data.subarray(0, end))
  let start = end + 1
  let compressed = type === 'zTXt'
  if (type === 'iTXt') {
    compressed = data[start] === 1
    start += 2
    for (let i = 0; i < 2; i++) {
      const separator = data.indexOf(0, start)
      if (separator < 0) return ''
      start = separator + 1
    }
  } else if (compressed) start++
  let text = data.subarray(start)
  if (compressed) {
    if (state.compressedBudget <= 0) return ''
    const capacity = Math.min(262144, state.compressedBudget)
    try {
      text = unzlibSync(text, { out: new Uint8Array(capacity) })
      state.compressedBudget -= Math.max(4096, text.length)
    } catch {
      state.compressedBudget -= capacity
      return ''
    }
  }
  const decoder = type === 'iTXt' ? utf8 : ascii
  return key + '\0' + decoder.decode(text.subarray(0, 262144))
}

function identify(data, state, fallback, type) {
  if (fallback === 'JUMBF' || fallback === 'C2PA') return inspectManifest(data, state, fallback)
  const head = ascii.decode(data.subarray(0, 128))
  if (head.startsWith('Exif\0\0')) return inspectExif(data.subarray(6), state)
  if (fallback === 'EXIF') return inspectExif(data, state)
  if (fallback === 'PNG text' && /^(prompt|workflow|parameters|negative prompt)\0/i.test(head)) {
    state.ai.add(/^workflow/i.test(head) ? 'AI workflow' : 'AI prompt / settings')
  } else if (/xmp|http:\/\/ns.adobe.com\/xap/i.test(head)) {
    state.tags.add('XMP')
  } else state.tags.add(fallback)

  if (['PNG text', 'XMP', 'Comment', 'IPTC / Photoshop'].includes(fallback) || /xmp|ns.adobe.com\/xap/i.test(head)) {
    const text = fallback === 'PNG text' ? pngText(data, type, state) : utf8.decode(data.subarray(0, 262144))
    if (/^(description|image description)\0/i.test(head) || /<dc:description\b/i.test(text)) {
      state.tags.add('Image description')
    }
    inspectText(text, state)
  }
}

function png(bytes, view, state) {
  const keep = new Set(['IHDR', 'PLTE', 'IDAT', 'IEND', 'tRNS', 'gAMA', 'cHRM', 'sRGB', 'sBIT', 'cICP'])
  const parts = [bytes.subarray(0, 8)]
  for (let p = 8; p + 12 <= bytes.length;) {
    const end = p + view.getUint32(p) + 12
    if (end > bytes.length) invalid()
    const type = ascii.decode(bytes.subarray(p + 4, p + 8))
    if (type === 'acTL') animated()
    if (keep.has(type)) parts.push(bytes.subarray(p, end))
    else {
      const label = {
        eXIf: 'EXIF', tEXt: 'PNG text', zTXt: 'PNG text', iTXt: 'PNG text',
        caBX: 'JUMBF', iCCP: 'Color profile', tIME: 'Date & time',
      }[type]
      identify(bytes.subarray(p + 8, end - 4), state, label || 'PNG ancillary data', type)
    }
    if (type === 'IEND') {
      if (end < bytes.length) state.tags.add('Trailing data')
      return parts
    }
    p = end
  }
  invalid()
}

function jpeg(bytes, view, state) {
  const parts = [bytes.subarray(0, 2)]
  let p = 2
  while (p < bytes.length) {
    const start = p
    if (bytes[p++] !== 255) invalid()
    while (bytes[p] === 255) p++
    const marker = bytes[p++]
    if (marker === 0xd9) {
      if (p < bytes.length) state.tags.add('Trailing data')
      parts.push(bytes.subarray(start, p))
      return parts
    }
    const size = view.getUint16(p)
    if (size < 2 || p + size > bytes.length) invalid()
    const data = bytes.subarray(p + 2, p + size)
    p += size
    if (marker === 0xfe || (marker >= 0xe0 && marker <= 0xef)) {
      // Adobe APP14 specifies how to interpret the color components.
      if (marker === 0xee && data.length === 12 && ascii.decode(data.subarray(0, 5)) === 'Adobe') {
        parts.push(bytes.subarray(start, p))
      } else {
        const label = { 0xe0: 'JFIF header', 0xe2: 'Profile / APP2', 0xeb: 'JUMBF',
          0xed: 'IPTC / Photoshop', 0xfe: 'Comment' }[marker]
        identify(data, state, label || 'Application data')
      }
    } else {
      // A progressive JPEG has multiple scans, with possible metadata between them.
      if (marker === 0xda) {
        while (p < bytes.length) {
          if (bytes[p] !== 255) { p++; continue }
          const next = bytes[p + 1]
          if (next === 0 || (next >= 0xd0 && next <= 0xd7)) p += 2
          else break
        }
      }
      parts.push(bytes.subarray(start, p))
    }
  }
  invalid()
}

function webp(bytes, view, state) {
  const header = bytes.slice(0, 12)
  const parts = [header]
  let p = 12
  while (p + 8 <= bytes.length) {
    const type = ascii.decode(bytes.subarray(p, p + 4))
    const size = view.getUint32(p + 4, true)
    const end = p + 8 + size + (size % 2)
    if (end > bytes.length) invalid()
    if (type === 'ANIM' || type === 'ANMF') animated()
    if (type === 'VP8X') {
      if (size !== 10) invalid()
      const chunk = bytes.slice(p, end)
      chunk[8] &= 0x10 // Preserve only the alpha flag.
      parts.push(chunk)
    } else if (['ALPH', 'VP8 ', 'VP8L'].includes(type)) parts.push(bytes.subarray(p, end))
    else identify(bytes.subarray(p + 8, p + 8 + size), state,
      { 'XMP ': 'XMP', EXIF: 'EXIF', ICCP: 'Color profile', C2PA: 'C2PA' }[type] || 'WebP ancillary data')
    p = end
  }
  if (p !== bytes.length) invalid()
  new DataView(header.buffer).setUint32(4, parts.reduce((sum, part) => sum + part.length, -8), true)
  return parts
}

export function strip(buffer) {
  const bytes = new Uint8Array(buffer)
  const view = new DataView(buffer)
  const state = { tags: new Set(), ai: new Set(), credentials: false, orientation: 1, compressedBudget: 1048576 }
  let type, parts
  if (view.getUint16(0) === 0xffd8) {
    type = 'image/jpeg'
    parts = jpeg(bytes, view, state)
  } else if (view.getUint32(0) === 0x89504e47 && view.getUint32(4) === 0x0d0a1a0a) {
    type = 'image/png'
    parts = png(bytes, view, state)
  } else if (view.getUint32(0) === 0x52494646 && view.getUint32(8) === 0x57454250) {
    type = 'image/webp'
    parts = webp(bytes, view, state)
  } else throw Error('Choose a JPEG, PNG or WebP image.')
  return {
    blob: new Blob(parts, { type }),
    tags: [...state.ai, ...(state.credentials ? ['Content Credentials (C2PA)'] : []), ...state.tags],
    other: [...state.tags],
    ai: [...state.ai],
    credentials: state.credentials,
    orientation: state.orientation,
    rotate: state.orientation !== 1,
  }
}
