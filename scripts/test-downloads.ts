import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { buildMasterCacheKey, canonicalizeMediaCacheUrl } from '../server/masterCache';
import { hasMp4MoovAtom, validateStagedMediaFile, verifyZipArchiveFile } from '../server/zipWorker';
import {
  parseContentRange,
  resolveEffectiveClientMastering,
  verifyZipBlobParts,
} from '../src/lib/folderSaver';

function toArrayBuffer(buf: Buffer): ArrayBuffer {
  return buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength) as ArrayBuffer;
}

function buildSingleEntryStoreZip(fileName: string, payload: Buffer, comment?: Buffer): Buffer {
  const nameBuf = Buffer.from(fileName, 'utf8');
  const commentBuf = comment ?? Buffer.alloc(0);

  // Local file header (30 bytes + name)
  const localHeader = Buffer.alloc(30 + nameBuf.length);
  localHeader.writeUInt32LE(0x04034b50, 0);
  localHeader.writeUInt16LE(20, 4); // version needed
  localHeader.writeUInt16LE(0, 6); // flags
  localHeader.writeUInt16LE(0, 8); // compression: STORE
  localHeader.writeUInt16LE(0, 10); // mod time
  localHeader.writeUInt16LE(0, 12); // mod date
  localHeader.writeUInt32LE(0, 14); // crc32 (unchecked by structural verifier)
  localHeader.writeUInt32LE(payload.length, 18); // compressed size
  localHeader.writeUInt32LE(payload.length, 22); // uncompressed size
  localHeader.writeUInt16LE(nameBuf.length, 26); // name len
  localHeader.writeUInt16LE(0, 28); // extra len
  nameBuf.copy(localHeader, 30);

  const cdOffset = localHeader.length + payload.length;

  // Central directory header (46 bytes + name)
  const cdHeader = Buffer.alloc(46 + nameBuf.length);
  cdHeader.writeUInt32LE(0x02014b50, 0);
  cdHeader.writeUInt16LE(20, 4); // version made by
  cdHeader.writeUInt16LE(20, 6); // version needed
  cdHeader.writeUInt16LE(0, 8); // flags
  cdHeader.writeUInt16LE(0, 10); // compression: STORE
  cdHeader.writeUInt16LE(0, 12);
  cdHeader.writeUInt16LE(0, 14);
  cdHeader.writeUInt32LE(0, 16);
  cdHeader.writeUInt32LE(payload.length, 20);
  cdHeader.writeUInt32LE(payload.length, 24);
  cdHeader.writeUInt16LE(nameBuf.length, 28);
  cdHeader.writeUInt16LE(0, 30); // extra len
  cdHeader.writeUInt16LE(0, 32); // comment len
  cdHeader.writeUInt16LE(0, 34); // disk start
  cdHeader.writeUInt16LE(0, 36); // internal attrs
  cdHeader.writeUInt32LE(0, 38); // external attrs
  cdHeader.writeUInt32LE(0, 42); // relative offset of local header
  nameBuf.copy(cdHeader, 46);

  // End of central directory (22 bytes + comment)
  const eocd = Buffer.alloc(22 + commentBuf.length);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(0, 4); // disk number
  eocd.writeUInt16LE(0, 6); // disk with cd
  eocd.writeUInt16LE(1, 8); // entries on disk
  eocd.writeUInt16LE(1, 10); // total entries
  eocd.writeUInt32LE(cdHeader.length, 12); // cd size
  eocd.writeUInt32LE(cdOffset, 16); // cd offset
  eocd.writeUInt16LE(commentBuf.length, 20); // comment len
  commentBuf.copy(eocd, 22);

  return Buffer.concat([localHeader, payload, cdHeader, eocd]);
}

function makeIsoBox(type: string, payloadSize: number): Buffer {
  const totalSize = 8 + payloadSize;
  const buf = Buffer.alloc(totalSize);
  buf.writeUInt32BE(totalSize, 0);
  buf.write(type, 4, 4, 'ascii');
  return buf;
}

async function runTests(): Promise<void> {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mba-test-downloads-'));
  let passed = 0;

  async function test(name: string, fn: () => void | Promise<void>): Promise<void> {
    await fn();
    passed += 1;
    console.log(`PASS ${name}`);
  }

  try {
    await test('canonicalizeMediaCacheUrl strips volatile CDN signing params', () => {
      const urlA =
        'https://scontent.example.com/v/video123.mp4?asset=1&oh=AAA111&oe=67000000&_nc_ht=cdn1&X-Amz-Signature=deadbeef&sig=xyz';
      const urlB =
        'https://SCOnTeNt.example.com/v/video123.mp4?sig=new&expires=999999&asset=1&oh=BBB222&oe=68000000&_nc_ht=cdn2&x-goog-signature=abc';
      assert.equal(canonicalizeMediaCacheUrl(urlA), canonicalizeMediaCacheUrl(urlB));
      assert.equal(canonicalizeMediaCacheUrl(urlA), 'https://scontent.example.com/v/video123.mp4?asset=1');
    });

    await test('buildMasterCacheKey stays stable across token rotation and preserves ytdlp params', () => {
      const key1 = buildMasterCacheKey({
        url: 'https://cdn.example.com/clip.mp4?id=42&oh=111&oe=222&signature=aaa',
        ext: 'mp4',
      });
      const key2 = buildMasterCacheKey({
        url: 'https://cdn.example.com/clip.mp4?signature=bbb&id=42&expire=999',
        ext: 'mp4',
      });
      assert.equal(key1, key2);

      const yt1080 = buildMasterCacheKey({
        url: '/api/v1/ytdlp/stream?url=https%3A%2F%2Fyoutu.be%2Fabc&quality=1080p',
        ext: 'mp4',
      });
      const yt720 = buildMasterCacheKey({
        url: '/api/v1/ytdlp/stream?url=https%3A%2F%2Fyoutu.be%2Fabc&quality=720p',
        ext: 'mp4',
      });
      assert.notEqual(yt1080, yt720);
      assert.equal(
        canonicalizeMediaCacheUrl('/api/v1/ytdlp/stream?url=https%3A%2F%2Fyoutu.be%2Fabc&quality=720p'),
        '/api/v1/ytdlp/stream?url=https%3A%2F%2Fyoutu.be%2Fabc&quality=720p'
      );
    });

    await test('verifyZipBlobParts and verifyZipArchiveFile validate real ZIPs and reject fake EOCD comments', () => {
      const payload = Buffer.from('hello-world-video-bytes');
      const validZip = buildSingleEntryStoreZip('clip.mp4', payload);
      assert.equal(verifyZipBlobParts([toArrayBuffer(validZip)]), true);

      const validZipPath = path.join(tmpDir, 'valid.zip');
      fs.writeFileSync(validZipPath, validZip);
      const validDiskRes = verifyZipArchiveFile(validZipPath);
      assert.equal(validDiskRes.valid, true);
      assert.equal(validDiskRes.entryCount, 1);

      // Valid ZIP whose comment contains an embedded fake PK\x05\x06 signature should still pass
      const fakeSigComment = Buffer.alloc(32, 0x41);
      fakeSigComment.writeUInt32LE(0x06054b50, 4);
      fakeSigComment.writeUInt16LE(0, 24);
      const zipWithComment = buildSingleEntryStoreZip('clip.mp4', payload, fakeSigComment);
      assert.equal(verifyZipBlobParts([toArrayBuffer(zipWithComment)]), true);
      const commentZipPath = path.join(tmpDir, 'comment.zip');
      fs.writeFileSync(commentZipPath, zipWithComment);
      assert.equal(verifyZipArchiveFile(commentZipPath).valid, true);

      // Truncated ZIP containing a fake PK\x05\x06 sequence with wrong commentLen must be rejected
      const fakeTail = Buffer.alloc(64, 0x20);
      fakeTail.writeUInt32LE(0x06054b50, 10);
      fakeTail.writeUInt16LE(0, 30); // claims 0-byte comment, but 32 bytes remain after EOCD
      const corruptZip = Buffer.concat([validZip.subarray(0, 40), fakeTail]);
      assert.equal(verifyZipBlobParts([toArrayBuffer(corruptZip)]), false);
      const corruptZipPath = path.join(tmpDir, 'corrupt.zip');
      fs.writeFileSync(corruptZipPath, corruptZip);
      assert.equal(verifyZipArchiveFile(corruptZipPath).valid, false);
    });

    await test('hasMp4MoovAtom and validateStagedMediaFile accept valid MP4 and reject truncated/HTML files', async () => {
      const ftyp = makeIsoBox('ftyp', 20);
      ftyp.write('isom', 8, 4, 'ascii');
      const moov = makeIsoBox('moov', 240);
      const validMp4Path = path.join(tmpDir, 'valid.mp4');
      fs.writeFileSync(validMp4Path, Buffer.concat([ftyp, moov]));

      const validStat = fs.statSync(validMp4Path);
      assert.equal(await hasMp4MoovAtom(validMp4Path, validStat.size), true);
      const validCheck = await validateStagedMediaFile(validMp4Path, 'mp4');
      assert.equal(validCheck.valid, true);

      // Truncated MP4 with ftyp + mdat but no moov atom
      const mdat = makeIsoBox('mdat', 260);
      const truncatedMp4Path = path.join(tmpDir, 'truncated.mp4');
      fs.writeFileSync(truncatedMp4Path, Buffer.concat([ftyp, mdat]));
      const truncStat = fs.statSync(truncatedMp4Path);
      assert.equal(await hasMp4MoovAtom(truncatedMp4Path, truncStat.size), false);
      const truncCheck = await validateStagedMediaFile(truncatedMp4Path, 'mp4');
      assert.equal(truncCheck.valid, false);
      assert.match(truncCheck.reason || '', /moov/i);

      // HTML error page disguised as .mp4
      const htmlPath = path.join(tmpDir, 'error.mp4');
      fs.writeFileSync(htmlPath, '<!doctype html><html><body>Access Denied</body></html>');
      const htmlCheck = await validateStagedMediaFile(htmlPath, 'mp4');
      assert.equal(htmlCheck.valid, false);
    });

    await test('parseContentRange handles exact totals, wildcard totals, and rejects malformed values', () => {
      assert.deepEqual(parseContentRange('bytes 0-99/1000'), { start: 0, end: 99, total: 1000 });
      assert.deepEqual(parseContentRange('bytes 100-199/*'), { start: 100, end: 199, total: null });
      assert.equal(parseContentRange(null), null);
      assert.equal(parseContentRange('items 0-9/10'), null);
      assert.equal(parseContentRange('bytes 200-100/1000'), null);
      assert.equal(parseContentRange('bytes 0-10/0'), null);
    });

    await test('resolveEffectiveClientMastering enforces mute-by-default unless explicitly allowed', () => {
      const def = resolveEffectiveClientMastering(undefined);
      assert.equal(def.audioMode, 'mute');

      const partial = resolveEffectiveClientMastering({
        enabled: true,
        profile: 'remaster',
        aspectRatio: 'original',
        framingMode: 'blur-pad',
        colorGrade: 'none',
        normalizeLoudness: false,
        stabilize: false,
        trimEdgesSec: 0,
        burnSubtitles: false,
        overlayText: '',
        crf: 18,
      } as unknown as NonNullable<Parameters<typeof resolveEffectiveClientMastering>[0]>);
      assert.equal(partial.audioMode, 'mute');

      const allowed = resolveEffectiveClientMastering({
        ...def,
        audioMode: 'original',
      });
      assert.equal(allowed.audioMode, 'original');
    });

    console.log(`\nAll ${passed} download pipeline tests passed.`);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

runTests().catch((err) => {
  console.error('Download pipeline test failed:', err);
  process.exit(1);
});
