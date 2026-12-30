import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { strip } from '../src/metadata.js'

function fixture(path) {
  return Uint8Array.from(readFileSync(new URL(path, import.meta.url))).buffer
}

for (const [name, expected] of [
  ['../src/sample.png', ['AI prompt / settings', 'AI workflow', 'XMP']],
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
  for (const name of ['../src/sample.png', 'fixtures/pic.jpg', 'fixtures/pic.webp']) {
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
  const png = fixture('../src/sample.png')
  new Uint8Array(png).set(Buffer.from('acTL'), 37)
  assert.throws(() => strip(png), /Animation/)
  const webp = fixture('fixtures/pic.webp')
  new Uint8Array(webp).set(Buffer.from('ANIM'), 12)
  assert.throws(() => strip(webp), /Animation/)
})
