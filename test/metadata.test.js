import { test } from 'node:test'
import { deflateSync, crc32 } from 'node:zlib'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { strip } from '../src/metadata.js'

function fixture(path) {
  return Uint8Array.from(readFileSync(new URL(path, import.meta.url))).buffer
}

for (const [name, expected] of [
  ['fixtures/ai-tags-demo.png', ['AI prompt / settings', 'AI workflow', 'XMP']],
  ['fixtures/pic.jpg', ['EXIF', 'GPS location', 'Camera']],
  ['fixtures/pic.webp', ['EXIF', 'GPS location', 'Camera']],
  ['fixtures/rot.jpg', ['EXIF', 'GPS location', 'Camera']],
]) {
  test(name + ' strips sensitive fields and is idempotent', async () => {
    const source = fixture(name)
    const { blob, tags, rotate } = strip(source)
    for (const tag of expected) assert.ok(tags.includes(tag), tag)
    assert.equal(rotate, name.endsWith('rot.jpg'))
    assert.ok(blob.size < source.byteLength)
    const result = await blob.arrayBuffer()
    assert.doesNotMatch(Buffer.from(result).toString('latin1'), /Exif|Demo camera|parameters|workflow|xmpmeta/)
    const clean = strip(result)
    assert.deepEqual(clean.tags, [])
    assert.deepEqual(await clean.blob.arrayBuffer(), result)
    if (blob.type === 'image/webp') {
      assert.equal(new DataView(result).getUint32(4, true), blob.size - 8)
    }
  })
}

test('rejects damaged images and unsupported input', () => {
  assert.throws(() => strip(new ArrayBuffer(10)))
  for (const name of ['fixtures/ai-tags-demo.png', 'fixtures/pic.jpg', 'fixtures/pic.webp']) {
    assert.throws(() => strip(fixture(name).slice(0, -1)))
  }
})

test('discards a comment between JPEG scans and ignores escaped markers', async () => {
  const scan = [255, 218, 0, 2, 33, 255, 0, 255, 208, 43]
  const comment = [255, 254, 0, 4, 65, 66]
  const data = Uint8Array.from([255, 216, ...scan, ...comment, ...scan, 255, 217, 99])
  const { blob, tags } = strip(data.buffer)
  assert.deepEqual(tags, ['Comment', 'Trailing data'])
  assert.deepEqual(new Uint8Array(await blob.arrayBuffer()), Uint8Array.from([255, 216, ...scan, ...scan, 255, 217]))
})

test('refuses animated containers instead of losing frames', () => {
  const png = fixture('fixtures/ai-tags-demo.png')
  new Uint8Array(png).set(Buffer.from('acTL'), 37)
  assert.throws(() => strip(png), /Animation/)
  const webp = fixture('fixtures/pic.webp')
  new Uint8Array(webp).set(Buffer.from('ANIM'), 12)
  assert.throws(() => strip(webp), /Animation/)
})

test('the sample photo loses EXIF data and retains its original JPEG scans', async () => {
  const input = fixture('../src/delicate-arch.jpg')
  const { tags, blob, rotate } = strip(input)
  assert.equal(rotate, false)
  assert.ok(tags.includes('Camera') && tags.includes('Date & time'))
  const output = await blob.arrayBuffer()
  assert.deepEqual(strip(output).tags, [])
  assert.equal(Buffer.from(output).includes('2005:08:24'), false)

  // Compare the last scan through the end marker, skipping the embedded thumbnail.
  const scan = buffer => {
    const data = Buffer.from(buffer)
    return data.subarray(data.lastIndexOf(Buffer.from([255, 218])), data.lastIndexOf(Buffer.from([255, 217])) + 2)
  }
  assert.ok(scan(output).length > 1000000)
  assert.deepEqual(scan(output), scan(input))
})

function jpgSegment(marker, content) {
  const jpg = Buffer.from(fixture('fixtures/pic.jpg'))
  const header = Buffer.from([255, marker, 0, 0])
  header.writeUInt16BE(content.length + 2, 2)
  return Uint8Array.from(Buffer.concat([jpg.subarray(0, 2), header, content, jpg.subarray(2)])).buffer
}

test('detects and removes an AI tool mention in the EXIF image description', async () => {
  const description = Buffer.from('Made with Stable Diffusion\0')
  const directory = Buffer.from('45786966000049492a000800000001000e010200000000001a00000000000000', 'hex')
  directory.writeUInt32LE(description.length, 20)
  const scan = strip(jpgSegment(0xe1, Buffer.concat([directory, description])))
  assert.ok(scan.tags.includes('Image description'))
  assert.deepEqual(scan.ai, ['AI tool mentioned'])
  assert.equal(scan.credentials, false)
  assert.equal(Buffer.from(await scan.blob.arrayBuffer()).includes('Stable Diffusion'), false)
})

test('distinguishes an XMP generation label from a generic image description', async () => {
  const makeXmp = value => Buffer.from('http://ns.adobe.com/xap/1.0/\0<x:xmpmeta>' + value + '</x:xmpmeta>')
  const xmp = makeXmp('<DigitalSourceType>http://cv.iptc.org/newscodes/digitalsourcetype/trainedAlgorithmicMedia</DigitalSourceType>')
  const scan = strip(jpgSegment(0xe1, xmp))
  assert.deepEqual(scan.ai, ['AI generation label'])
  assert.equal(scan.credentials, false)
  assert.deepEqual(strip(await scan.blob.arrayBuffer()).tags, [])
  const plain = strip(jpgSegment(0xe1, makeXmp('<dc:description>AI conference</dc:description>')))
  assert.ok(plain.other.includes('Image description'))
  assert.deepEqual(plain.ai, [])
  const declared = strip(jpgSegment(0xe1, makeXmp('<dc:description>AI-generated artwork</dc:description>')))
  assert.deepEqual(declared.ai, ['AI generation mentioned'])
})

// Synthetic container headers test detection only, without asserting authenticity.
const store = Buffer.from('000000266a756d620000001e6a756d646332706100110010800000aa00389b71036332706100', 'hex')
const jp = Buffer.from('4a50021100000001', 'hex')
test('recognizes C2PA separately from generic JPEG JUMBF data', async () => {
  const data = Buffer.concat([jp, store])
  const scan = strip(jpgSegment(0xeb, data))
  assert.equal(scan.credentials, true)
  assert.deepEqual(scan.ai, [])
  assert.equal(Buffer.from(await scan.blob.arrayBuffer()).includes('jumdc2pa'), false)
  const other = Buffer.from(data)
  other[jp.length + 16] = 0
  const generic = strip(jpgSegment(0xeb, other))
  assert.equal(generic.credentials, false)
  assert.ok(generic.tags.includes('JUMBF'))
})

test('PNG caBX and WebP C2PA blocks are detected and removed independently of AI fields', async () => {
  const png = Buffer.from(fixture('fixtures/ai-tags-demo.png'))
  const webp = Buffer.from(fixture('fixtures/pic.webp'))
  const pngHeader = Buffer.from('0000002663614258', 'hex')
  const webpHeader = Buffer.from('4332504126000000', 'hex')
  const examples = [
    Buffer.concat([png.subarray(0, 33), pngHeader, store, Buffer.alloc(4), png.subarray(33)]),
    Buffer.concat([webp, webpHeader, store]),
  ]
  examples[1].writeUInt32LE(examples[1].length - 8, 4)
  for (const input of examples) {
    const result = strip(Uint8Array.from(input).buffer)
    assert.ok(result.credentials)
    assert.equal(result.ai.length, result.blob.type === 'image/png' ? 2 : 0)
    const data = await result.blob.arrayBuffer()
    assert.equal(Buffer.from(data).includes('jumdc2pa'), false)
    assert.equal(strip(data).credentials, false)
  }
})

test('the generated demo PNG has real AI source metadata and retains its pixels after cleaning', async () => {
  const input = fixture('../src/alpine-drive.png')
  const before = strip(input)
  assert.ok(before.credentials)
  assert.ok(before.ai.includes('AI source mentioned in C2PA'))
  assert.ok(Buffer.from(input).includes('ChatGPT'))
  const output = await before.blob.arrayBuffer()
  const after = strip(output)
  assert.equal(after.credentials, false)
  assert.deepEqual(after.tags, [])
  assert.deepEqual(after.ai, [])

  // Remove only the single caBX chunk from the expected bytes. Every
  // compressed pixel, header and checksum must otherwise match exactly.
  const png = Buffer.from(input)
  const start = png.indexOf('caBX') - 4
  assert.ok(start > 8)
  const end = start + png.readUInt32BE(start) + 12
  assert.deepEqual(Buffer.from(output), Buffer.concat([png.subarray(0, start), png.subarray(end)]))
})

test('PNG descriptions support compressed Latin-1 and UTF-8 metadata', async () => {
  const base = Buffer.from(await strip(fixture('fixtures/ai-tags-demo.png')).blob.arrayBuffer())
  for (const [type, value] of [
    ['zTXt', Buffer.concat([Buffer.from('Description\0\0'), deflateSync('Generated with Stable Diffusion')])],
    ['iTXt', Buffer.from('Description\0\0\0en\0\0Created with DALL·E 3')],
    ['iTXt', Buffer.concat([Buffer.from('Description\0\x01\0en\0\0'), deflateSync('Midjourney')])],
  ]) {
    const chunk = Buffer.alloc(value.length + 12)
    chunk.writeUInt32BE(value.length)
    chunk.write(type, 4)
    value.copy(chunk, 8)
    chunk.writeUInt32BE(crc32(chunk.subarray(4, -4)), chunk.length - 4)
    const input = Buffer.concat([base.subarray(0, 33), chunk, base.subarray(33)])
    const { ai, blob } = strip(Uint8Array.from(input).buffer)
    assert.deepEqual(ai, ['AI tool mentioned'])
    assert.deepEqual(Buffer.from(await blob.arrayBuffer()), base)
  }
})

test('damaged EXIF can be discarded without rejecting the JPEG', async () => {
  const data = jpgSegment(0xe1, Buffer.from('Exif\0\0bad'))
  const { blob, tags } = strip(data)
  assert.ok(tags.includes('EXIF'))
  const reference = strip(fixture('fixtures/pic.jpg'))
  assert.deepEqual(await blob.arrayBuffer(), await reference.blob.arrayBuffer())
})
