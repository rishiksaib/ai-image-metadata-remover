// Walk the image container. Never search compressed pixels for metadata.
const ascii = new TextDecoder('latin1')
const invalid = () => { throw Error('Damaged or unsupported image.') }
const animated = () => { throw Error('Please choose a still image. Animation is unsupported.') }

function inspectExif(bytes, state) {
  state.tags.add('EXIF')
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.length)
  const little = view.getUint16(0) === 0x4949
  const short = n => view.getUint16(n, little)
  if ((!little && short(0) !== 0x4d4d) || short(2) !== 42) invalid()
  const start = view.getUint32(4, little)
  const length = short(start)
  for (let i = 0; i < length; i++) {
    const p = start + 2 + i * 12
    const tag = short(p)
    if (tag === 0x8825) state.tags.add('GPS location')
    if (tag === 0x010f || tag === 0x0110) state.tags.add('Camera')
    if (tag === 0x0132) state.tags.add('Date & time')
    if (tag === 0x0112 && short(p + 8) > 1) state.rotate = true
  }
}

function identify(data, state, fallback) {
  const head = ascii.decode(data.subarray(0, 128))
  if (head.startsWith('Exif\0\0')) return inspectExif(data.subarray(6), state)
  if (fallback === 'EXIF') return inspectExif(data, state)
  if (/^(prompt|workflow|parameters|negative prompt)\0/i.test(head)) {
    state.tags.add(/^workflow/i.test(head) ? 'AI workflow' : 'AI prompt / settings')
  } else if (/xmp|http:\/\/ns.adobe.com\/xap/i.test(head)) {
    state.tags.add('XMP')
  } else state.tags.add(fallback)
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
        caBX: 'Content credentials', iCCP: 'Color profile', tIME: 'Date & time',
      }[type]
      identify(bytes.subarray(p + 8, end - 4), state, label || 'PNG ancillary data')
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
      { 'XMP ': 'XMP', EXIF: 'EXIF', ICCP: 'Color profile' }[type] || 'WebP ancillary data')
    p = end
  }
  if (p !== bytes.length) invalid()
  new DataView(header.buffer).setUint32(4, parts.reduce((sum, part) => sum + part.length, -8), true)
  return parts
}

export function strip(buffer) {
  const bytes = new Uint8Array(buffer)
  const view = new DataView(buffer)
  const state = { tags: new Set(), rotate: false }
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
  return { blob: new Blob(parts, { type }), tags: [...state.tags], rotate: state.rotate }
}
