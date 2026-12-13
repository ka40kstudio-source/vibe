import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import sharp from 'sharp';
import { HttpError } from './http.js';

const run = promisify(execFile);
// Только локальные файлы и только контейнеры MP4/WebM: ffmpeg не должен открывать плейлисты и сетевые адреса
const INPUT = ['-protocol_whitelist', 'file', '-format_whitelist', 'mov,mp4,m4a,3gp,3g2,mj2,matroska,webm'];

export interface Probe { container: 'mp4' | 'webm'; vcodec: string; acodec?: string; width: number; height: number; duration: number }

export async function probe(file: string): Promise<Probe> {
  let info: any;
  try {
    const { stdout } = await run('ffprobe', ['-v', 'error', ...INPUT, '-print_format', 'json', '-show_format', '-show_streams', file], { timeout: 30_000 });
    info = JSON.parse(stdout);
  } catch {
    throw new HttpError(400, 'Не удалось прочитать видео. Поддерживаются только MP4 и WebM');
  }
  const v = info.streams?.find((s: any) => s.codec_type === 'video' && !s.disposition?.attached_pic);
  if (!v) throw new HttpError(400, 'В файле нет видеодорожки');
  const a = info.streams.find((s: any) => s.codec_type === 'audio');
  const rotation = Math.abs(Number(v.side_data_list?.find((d: any) => 'rotation' in d)?.rotation ?? 0));
  const turned = rotation % 180 === 90;
  let duration = Number(info.format?.duration);
  if (!Number.isFinite(duration)) duration = await measure(file);
  return {
    container: String(info.format.format_name).includes('webm') && ['vp8', 'vp9', 'av1'].includes(v.codec_name) ? 'webm' : 'mp4',
    vcodec: v.codec_name,
    acodec: a?.codec_name,
    width: turned ? v.height : v.width,
    height: turned ? v.width : v.height,
    duration,
  };
}

// WebM из MediaRecorder не содержит длительности — считаем по последнему пакету
async function measure(file: string): Promise<number> {
  const { stdout } = await run('ffprobe', ['-v', 'error', ...INPUT, '-show_entries', 'packet=pts_time', '-of', 'csv=p=0', file], {
    maxBuffer: 64 * 1024 * 1024,
    timeout: 60_000,
  });
  let max = 0;
  for (const line of stdout.split('\n')) max = Math.max(max, parseFloat(line) || 0);
  if (!max) throw new HttpError(400, 'Не удалось определить длительность видео');
  return max;
}

/** Приводит файл к формату, который играет на Android, iOS и Windows, и переносит индекс в начало для быстрого старта. */
export async function prepareVideo(src: string, info: Probe, outBase: string) {
  if (info.container === 'webm') {
    const out = `${outBase}.webm`;
    await run('ffmpeg', ['-y', '-v', 'error', ...INPUT, '-i', src, '-c', 'copy', out], { timeout: 300_000 });
    return { file: out, mime: 'video/webm', ext: 'webm' };
  }
  const out = `${outBase}.mp4`;
  const copy = info.vcodec === 'h264' && (!info.acodec || info.acodec === 'aac' || info.acodec === 'mp3');
  const codec = copy
    ? ['-c', 'copy']
    : ['-c:v', 'libx264', '-preset', 'veryfast', '-crf', '23', '-pix_fmt', 'yuv420p', '-vf', 'scale=trunc(iw/2)*2:trunc(ih/2)*2', '-c:a', 'aac'];
  await run('ffmpeg', ['-y', '-v', 'error', ...INPUT, '-i', src, '-map', '0:v:0', '-map', '0:a:0?', ...codec, '-movflags', '+faststart', out], { timeout: 900_000 });
  return { file: out, mime: 'video/mp4', ext: 'mp4' };
}

export async function frame(src: string, at: number, out: string) {
  await run('ffmpeg', ['-y', '-v', 'error', '-ss', String(Math.max(0, at)), ...INPUT, '-i', src, '-frames:v', '1', out], { timeout: 60_000 });
}

export async function toWebp(src: string, out: string, width: number, height?: number) {
  try {
    await sharp(src, { limitInputPixels: 50_000_000 })
      .rotate()
      .resize(width, height, { fit: height ? 'cover' : 'inside', withoutEnlargement: true })
      .webp({ quality: 80 })
      .toFile(out);
  } catch {
    throw new HttpError(400, 'Файл не является поддерживаемым изображением');
  }
}

// Только аудиоконтейнеры
const AUDIO = ['-protocol_whitelist', 'file', '-format_whitelist', 'mp3,mov,mp4,m4a,aac,wav,ogg,flac'];

/** Проверяет аудиофайл и перекодирует в AAC: такой формат играет на всех устройствах. */
export async function prepareAudio(src: string, out: string) {
  try {
    await run('ffmpeg', ['-y', '-v', 'error', ...AUDIO, '-i', src, '-map', '0:a:0', '-vn', '-t', '600', '-c:a', 'aac', '-b:a', '160k', '-movflags', '+faststart', out], { timeout: 300_000 });
    const { stdout } = await run('ffprobe', ['-v', 'error', ...AUDIO, '-show_entries', 'format=duration', '-of', 'csv=p=0', out], { timeout: 30_000 });
    return parseFloat(stdout) || 0;
  } catch {
    throw new HttpError(400, 'Не удалось прочитать звук. Подойдут MP3, M4A, AAC, WAV, OGG или FLAC');
  }
}

/** Заменяет звук ролика выбранной мелодией; короткая мелодия повторяется. */
export async function replaceAudio(video: string, audio: string, duration: number, out: string) {
  const codec = out.endsWith('.webm') ? 'libopus' : 'aac';
  await run('ffmpeg', ['-y', '-v', 'error', ...INPUT, '-i', video, '-stream_loop', '-1', ...AUDIO, '-i', audio,
    '-map', '0:v:0', '-map', '1:a:0', '-c:v', 'copy', '-c:a', codec, '-t', String(duration), ...(codec === 'aac' ? ['-movflags', '+faststart'] : []), out], { timeout: 600_000 });
}
