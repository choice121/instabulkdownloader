import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import {
  analyzeMedia,
  FFMPEG_BIN,
  getProcessingCapabilities,
  probeMediaDetailed,
} from '../server/mediaAnalyzer';
import {
  getWorkerPoolStats,
  masterMediaFile,
  normalizeMasteringOptions,
  ORIGINAL_MUTE_DEFAULTS,
  PROFESSIONAL_REMASTER_DEFAULTS,
} from '../server/mediaMaster';

const execFileAsync = promisify(execFile);

async function runFfmpeg(args: string[]) {
  await execFileAsync(FFMPEG_BIN, ['-y', '-hide_banner', '-loglevel', 'error', ...args]);
}

async function getVideoStreamMd5(filePath: string): Promise<string> {
  const { stdout } = await execFileAsync(FFMPEG_BIN, [
    '-hide_banner',
    '-loglevel',
    'error',
    '-i',
    filePath,
    '-map',
    '0:v:0',
    '-c:v',
    'copy',
    '-f',
    'md5',
    '-',
  ]);
  return stdout.trim();
}

async function main() {
  const dir = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'mba-test-'));
  console.log('Testing post-download processing engine in', dir);

  try {
    // 1. Capabilities check
    const caps = await getProcessingCapabilities(getWorkerPoolStats());
    assert.equal(caps.ffmpegAvailable, true, 'FFmpeg must be available');
    assert.equal(caps.ffprobeAvailable, true, 'FFprobe must be available');
    assert.equal(caps.encoders.libx264, true, 'libx264 must be available');
    assert.equal(caps.encoders.libx265, true, 'libx265 must be available');
    assert.equal(caps.filters.ssim, true, 'SSIM filter must be available');
    assert.equal(caps.filters.psnr, true, 'PSNR filter must be available');
    assert.equal(caps.filters.cas, true, 'CAS filter must be available');
    assert.equal(caps.filters.loudnorm, true, 'loudnorm filter must be available');
    console.log('PASS 1: Capabilities probe ->', {
      ffmpeg: caps.ffmpegVersion,
      hwAccel: caps.hwAccelAvailable,
      vmaf: caps.vmafAvailable,
    });

    // Generate synthetic test fixtures:
    // A) Clean 16:9 1280x720 30fps well-exposed video with quiet audio (-26 LUFS)
    const clean720p = path.join(dir, 'clean_720p.mp4');
    await runFfmpeg([
      '-f', 'lavfi', '-i', 'testsrc2=size=1280x720:rate=30:duration=4',
      '-f', 'lavfi', '-i', 'sine=frequency=440:sample_rate=48000:duration=4',
      '-af', 'volume=0.12',
      '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-preset', 'ultrafast', '-crf', '20',
      '-c:a', 'aac', '-b:a', '128k',
      clean720p,
    ]);

    // B) Dark/under-exposed 640x360 23.976fps NTSC video with loud audio
    const darkNtsc = path.join(dir, 'dark_ntsc.mp4');
    await runFfmpeg([
      '-f', 'lavfi', '-i', 'color=c=#181c22:size=640x360:rate=24000/1001:duration=3',
      '-f', 'lavfi', '-i', 'sine=frequency=330:sample_rate=48000:duration=3',
      '-af', 'volume=0.98',
      '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-preset', 'ultrafast', '-crf', '22',
      '-c:a', 'aac', '-b:a', '128k',
      darkNtsc,
    ]);

    // C) Multi-scene 6-second video (3 distinct scenes) for Creative Reconstruction transitions
    const multiScene = path.join(dir, 'multi_scene.mp4');
    await runFfmpeg([
      '-f', 'lavfi', '-i', 'color=c=red:size=640x360:rate=30:duration=2',
      '-f', 'lavfi', '-i', 'color=c=blue:size=640x360:rate=30:duration=2',
      '-f', 'lavfi', '-i', 'color=c=green:size=640x360:rate=30:duration=2',
      '-f', 'lavfi', '-i', 'sine=frequency=520:sample_rate=48000:duration=6',
      '-filter_complex', '[0:v][1:v][2:v]concat=n=3:v=1:a=0[v]',
      '-map', '[v]', '-map', '3:a',
      '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-preset', 'ultrafast', '-crf', '20',
      '-c:a', 'aac', '-b:a', '128k',
      multiScene,
    ]);

    // D) Corrupt file fixture
    const corrupt = path.join(dir, 'corrupt.mp4');
    await fs.promises.writeFile(corrupt, 'NOT_A_REAL_VIDEO_DATA');

    // E) Audio-only fixture
    const audioOnly = path.join(dir, 'quiet.mp3');
    await runFfmpeg([
      '-f', 'lavfi', '-i', 'sine=frequency=440:sample_rate=48000:duration=3',
      '-af', 'volume=0.08',
      '-c:a', 'libmp3lame', '-b:a', '128k',
      audioOnly,
    ]);

    // F) Image fixture
    const sampleImg = path.join(dir, 'sample.jpg');
    await runFfmpeg([
      '-f', 'lavfi', '-i', 'testsrc2=size=800x600:rate=1:duration=1',
      '-frames:v', '1',
      sampleImg,
    ]);

    // 2. Exact FPS probing check (23.976 must NOT be rounded to 24 or clamped!)
    const ntscProbe = await probeMediaDetailed(darkNtsc);
    assert.ok(ntscProbe.fps > 23.9 && ntscProbe.fps < 24.0, `Expected ~23.976 fps, got ${ntscProbe.fps}`);
    assert.equal(ntscProbe.width, 640);
    assert.equal(ntscProbe.height, 360);
    console.log('PASS 2: Exact NTSC FPS preserved ->', ntscProbe.fps, `(${ntscProbe.fpsNum}/${ntscProbe.fpsDen})`);

    // 3. Adaptive analysis checks
    const cleanAnalysis = await analyzeMedia(clean720p, undefined, { detectScenes: false });
    assert.equal(cleanAnalysis.probe.hasVideo, true);
    assert.equal(cleanAnalysis.probe.hasAudio, true);
    assert.equal(cleanAnalysis.needsLoudnessNorm, true, 'Quiet audio should trigger loudness norm');
    console.log('PASS 3a: Clean 720p analysis ->', {
      meanLuma: cleanAnalysis.meanLuma,
      isWellExposed: cleanAnalysis.isWellExposed,
      lufs: cleanAnalysis.integratedLufs,
      needsNorm: cleanAnalysis.needsLoudnessNorm,
    });

    const darkAnalysis = await analyzeMedia(darkNtsc, undefined, { detectScenes: false });
    assert.equal(darkAnalysis.isWellExposed, false, 'Dark fixture should be flagged under-exposed');
    assert.equal(darkAnalysis.needsExposureCorrection, 'lift');
    console.log('PASS 3b: Dark video detected ->', {
      meanLuma: darkAnalysis.meanLuma,
      correction: darkAnalysis.needsExposureCorrection,
    });

    // 4. Profile 1 (Pro Remaster) lossless video copy when clean + 2-pass EBU R128 loudness
    const remasterOut = path.join(dir, 'remaster_out.mp4');
    const remasterRes = await masterMediaFile(clean720p, remasterOut, {
      ext: 'mp4',
      mastering: {
        ...PROFESSIONAL_REMASTER_DEFAULTS,
        profile: 'remaster',
        adaptiveAnalysis: true,
        allowPassthroughWhenClean: true,
        audioMode: 'original',
        audioNormMode: 'auto',
        normalizeLoudness: true,
        denoise: 'off',
        sharpen: 'off',
        runQa: true,
      },
    });
    assert.equal(remasterRes.effectiveProfile, 'remaster');
    assert.equal(remasterRes.videoStreamCopied, true, 'Clean H.264 video should stream-copy losslessly!');
    assert.equal(remasterRes.qa?.passed, true, 'QA should pass');
    assert.ok(remasterRes.operationsApplied.includes('audio-loudnorm-2pass'), 'Should use 2-pass loudnorm');
    assert.ok(
      remasterRes.qa?.outputIntegratedLufs !== null &&
        Math.abs((remasterRes.qa.outputIntegratedLufs ?? 0) - -14) < 3.0,
      `Expected normalized output near -14 LUFS, got ${remasterRes.qa?.outputIntegratedLufs}`
    );
    console.log('PASS 4: Pro Remaster lossless video copy + 2-pass EBU R128 ->', {
      videoCopied: remasterRes.videoStreamCopied,
      ops: remasterRes.operationsApplied,
      ssim: remasterRes.qa?.ssim,
      outLufs: remasterRes.qa?.outputIntegratedLufs,
    });

    // 5. Profile 1 Adaptive exposure lift on dark video + SSIM/PSNR check
    const liftedOut = path.join(dir, 'lifted_out.mp4');
    const liftedRes = await masterMediaFile(darkNtsc, liftedOut, {
      ext: 'mp4',
      mastering: normalizeMasteringOptions({
        profile: 'remaster',
        adaptiveAnalysis: true,
        allowPassthroughWhenClean: true,
        runQa: true,
      }),
    });
    assert.equal(liftedRes.videoStreamCopied, false, 'Under-exposed video should be lifted');
    assert.ok(liftedRes.operationsApplied.includes('adaptive-exposure-lift'));
    assert.equal(liftedRes.qa?.passed, true);
    assert.ok(liftedRes.qa?.output.fps && liftedRes.qa.output.fps > 23.9 && liftedRes.qa.output.fps < 24.0);
    console.log('PASS 5: Adaptive exposure lift + FPS preservation ->', {
      ops: liftedRes.operationsApplied,
      outFps: liftedRes.qa?.output.fps,
      qaPassed: liftedRes.qa?.passed,
      ssim: liftedRes.qa?.ssim,
    });

    // 6. Profile 2 (Creative Edit) with scene boundary detection + dissolve transitions (chronology preserved)
    const creativeOut = path.join(dir, 'creative_out.mp4');
    const creativeRes = await masterMediaFile(multiScene, creativeOut, {
      ext: 'mp4',
      mastering: normalizeMasteringOptions({
        profile: 'creative',
        colorGrade: 'warm',
        transitionStyle: 'dissolve',
        preserveChronology: true,
        brandWatermarkEnabled: true,
        brandWatermarkText: 'Test; 100% %{pts}: "Safe"',
        runQa: true,
      }),
    });
    assert.equal(creativeRes.effectiveProfile, 'creative');
    assert.ok(creativeRes.operationsApplied.includes('brand-watermark-bottom-left'));
    assert.ok(creativeRes.operationsApplied.includes('scene-transitions-dissolve'), 'Should detect scenes & apply dissolve');
    assert.equal(creativeRes.qa?.passed, true);
    console.log('PASS 6: Creative Edit (scene transitions + injection-safe textfile watermark) ->', {
      scenes: creativeRes.analysis?.sceneBoundariesSec,
      ops: creativeRes.operationsApplied,
      qaPassed: creativeRes.qa?.passed,
    });

    // 7. Profile 3 (Social Ready) 9:16 blur-pad + H.265 (HEVC hvc1) + QA check
    const socialOut = path.join(dir, 'social_9x16.mp4');
    const socialRes = await masterMediaFile(clean720p, socialOut, {
      ext: 'mp4',
      mastering: normalizeMasteringOptions({
        profile: 'social',
        aspectRatio: '9:16',
        framingMode: 'blur-pad',
        codec: 'h265',
        preset: 'veryfast',
        crf: 22,
        runQa: true,
      }),
    });
    assert.equal(socialRes.effectiveProfile, 'social');
    assert.equal(socialRes.codecUsed, 'libx265');
    assert.equal(socialRes.qa?.output.width, 1080);
    assert.equal(socialRes.qa?.output.height, 1920);
    assert.equal(socialRes.qa?.resolutionMatch, true);
    assert.equal(socialRes.qa?.passed, true);
    console.log('PASS 7: Social Ready 9:16 blur-pad + H.265 hvc1 ->', {
      outRes: `${socialRes.qa?.output.width}x${socialRes.qa?.output.height}`,
      codec: socialRes.codecUsed,
      qaPassed: socialRes.qa?.passed,
    });

    // 8. Audio-only 2-pass EBU R128 mastering
    const audioOut = path.join(dir, 'quiet_master.mp3');
    const audioRes = await masterMediaFile(audioOnly, audioOut, {
      ext: 'mp3',
      mastering: normalizeMasteringOptions({ profile: 'remaster', audioNormMode: 'auto', runQa: true }),
    });
    assert.equal(audioRes.qa?.passed, true);
    assert.ok(audioRes.qa?.outputIntegratedLufs !== null && Math.abs((audioRes.qa.outputIntegratedLufs ?? 0) - -14) < 3.0);
    console.log('PASS 8: Audio-only 2-pass EBU R128 ->', {
      inLufs: audioRes.analysis?.integratedLufs,
      outLufs: audioRes.qa?.outputIntegratedLufs,
      ops: audioRes.operationsApplied,
    });

    // 9. Image sanitize + overlay
    const imgOut = path.join(dir, 'sample_out.jpg');
    const imgRes = await masterMediaFile(sampleImg, imgOut, {
      ext: 'jpg',
      mastering: normalizeMasteringOptions({
        profile: 'social',
        aspectRatio: '1:1',
        framingMode: 'crop',
        brandWatermarkEnabled: true,
        brandWatermarkText: 'Studio 100%',
      }),
    });
    assert.ok(imgRes.operationsApplied.includes('brand-watermark-bottom-left'));
    const imgProbe = await probeMediaDetailed(imgOut);
    assert.equal(imgProbe.width, 1080);
    assert.equal(imgProbe.height, 1080);
    console.log('PASS 9: Image crop 1:1 + watermark ->', `${imgProbe.width}x${imgProbe.height}`);

    // 10. Failure handling on corrupt input (must reject cleanly, never fake success!)
    const badOut = path.join(dir, 'bad_out.mp4');
    let failedCleanly = false;
    try {
      await masterMediaFile(corrupt, badOut, {
        ext: 'mp4',
        mastering: PROFESSIONAL_REMASTER_DEFAULTS,
      });
    } catch (err) {
      failedCleanly = err instanceof Error && err.message.includes('Unable to inspect media container');
    }
    assert.equal(failedCleanly, true, 'Corrupt media must fail with a descriptive error');
    assert.equal(getWorkerPoolStats().activeWorkers, 0, 'Worker slot must be released after failure');
    console.log('PASS 10: Corrupt media rejected cleanly & worker slot released');

    // 11. Default audio drop (-an) across passthrough/remaster keeps video sharp and audio-free
    const muteCopyOut = path.join(dir, 'mute_copy.mp4');
    const muteCopyRes = await masterMediaFile(clean720p, muteCopyOut, {
      ext: 'mp4',
      mastering: normalizeMasteringOptions({ profile: 'remaster', audioMode: 'mute', runQa: true }),
    });
    assert.equal(muteCopyRes.qa?.passed, true);
    assert.equal(muteCopyRes.qa?.output.hasAudio, false, 'Default remaster must completely drop audio stream');
    assert.equal(muteCopyRes.videoStreamCopied, true, 'Clean video with mute should stream-copy losslessly');

    const muteWmOut = path.join(dir, 'mute_wm.mp4');
    const muteWmRes = await masterMediaFile(clean720p, muteWmOut, {
      ext: 'mp4',
      mastering: normalizeMasteringOptions({
        profile: 'remaster',
        audioMode: 'mute',
        brandWatermarkEnabled: true,
        brandWatermarkText: 'choice properties',
        runQa: true,
      }),
    });
    assert.equal(muteWmRes.qa?.passed, true);
    assert.equal(muteWmRes.qa?.output.hasAudio, false, 'Watermarked video must completely drop audio stream');
    assert.ok(muteWmRes.operationsApplied.includes('audio-muted'));
    console.log('PASS 11: Default audio drop (-an) verified ->', {
      copyHasAudio: muteCopyRes.qa?.output.hasAudio,
      wmHasAudio: muteWmRes.qa?.output.hasAudio,
      wmSizeBytes: muteWmRes.qa?.fileSizeBytes,
    });

    // 12. Opt-in gate (Processing OFF): even if stale remaster/watermark/scale options are supplied,
    // enabled:false forces 100/100 bit-exact video stream copy + audio stripped (-an), and byte-identical image copy.
    const disabledNormalized = normalizeMasteringOptions({
      enabled: false,
      profile: 'remaster',
      brandWatermarkEnabled: true,
      brandWatermarkText: 'Should Be Ignored',
      maxResolutionHeight: 720,
      colorGrade: 'vivid',
      audioMode: 'mute',
    });
    assert.equal(disabledNormalized.enabled, false);
    assert.equal(disabledNormalized.profile, 'passthrough');
    assert.equal(disabledNormalized.brandWatermarkEnabled, false);
    assert.equal(disabledNormalized.maxResolutionHeight, null);

    const optOutOut = path.join(dir, 'opt_out_original_mute.mp4');
    const optOutRes = await masterMediaFile(clean720p, optOutOut, {
      ext: 'mp4',
      mastering: { ...ORIGINAL_MUTE_DEFAULTS, runQa: true },
    });
    assert.equal(optOutRes.effectiveProfile, 'passthrough');
    assert.equal(optOutRes.videoStreamCopied, true);
    assert.equal(optOutRes.codecUsed, 'copy');
    assert.equal(optOutRes.qa?.passed, true);
    assert.equal(optOutRes.qa?.output.hasAudio, false, 'Processing OFF must drop audio track (-an)');

    const [srcVideoMd5, outVideoMd5] = await Promise.all([
      getVideoStreamMd5(clean720p),
      getVideoStreamMd5(optOutOut),
    ]);
    assert.equal(outVideoMd5, srcVideoMd5, 'Video elementary stream MD5 must be 100% bit-for-bit identical');

    const imgOptOut = path.join(dir, 'sample_opt_out.jpg');
    await masterMediaFile(sampleImg, imgOptOut, {
      ext: 'jpg',
      mastering: disabledNormalized,
    });
    const [srcImgSha, outImgSha] = await Promise.all([
      fs.promises.readFile(sampleImg).then((b) => crypto.createHash('sha256').update(b).digest('hex')),
      fs.promises.readFile(imgOptOut).then((b) => crypto.createHash('sha256').update(b).digest('hex')),
    ]);
    assert.equal(outImgSha, srcImgSha, 'Images with processing OFF must be byte-for-byte identical');

    console.log('PASS 12: Processing OFF 100/100 bit-exact video copy (-c:v copy -an) + byte-exact image verified ->', {
      videoStreamMd5Match: outVideoMd5 === srcVideoMd5,
      hasAudio: optOutRes.qa?.output.hasAudio,
      imageByteMatch: outImgSha === srcImgSha,
    });

    console.log('\nALL 12 PROCESSING ENGINE TESTS PASSED!');
  } finally {
    await fs.promises.rm(dir, { recursive: true, force: true }).catch(() => {});
  }
}

main().catch((err) => {
  console.error('TEST FAILED:', err);
  process.exit(1);
});
