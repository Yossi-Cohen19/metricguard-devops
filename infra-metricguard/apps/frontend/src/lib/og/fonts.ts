import fs from 'node:fs/promises';
import path from 'node:path';
import process from 'node:process';

export interface OgFontFace {
  file: string;
  name: string;
  weight: 100 | 200 | 300 | 400 | 500 | 600 | 700 | 800 | 900;
  style: 'normal' | 'italic';
}

export interface OgFontDescriptor {
  name: string;
  data: ArrayBuffer;
  weight: OgFontFace['weight'];
  style: OgFontFace['style'];
}

export interface LoadOgFontsOpts {
  fontDir: string;
  faces: OgFontFace[];
}

const cache = new Map<string, ArrayBuffer>();

export function _resetFontCache(): void {
  cache.clear();
}

async function readAsArrayBuffer(absPath: string): Promise<ArrayBuffer> {
  const hit = cache.get(absPath);
  if (hit) return hit;
  let buf: Buffer;
  try {
    buf = await fs.readFile(absPath);
  } catch (err: unknown) {
    const code = (err as { code?: string }).code;
    if (code === 'ENOENT') {
      throw new Error(`og fonts: missing TTF/OTF file at ${absPath}`);
    }
    throw err;
  }
  // Copy into a fresh ArrayBuffer so the result is bound to the caller's global
  // ArrayBuffer constructor (jsdom/Node share the same in modern Node, but
  // Buffer.buffer can be a SharedArrayBuffer or a pooled slab — copying is safer).
  const ab = new ArrayBuffer(buf.byteLength);
  new Uint8Array(ab).set(buf);
  cache.set(absPath, ab);
  return ab;
}

export async function loadOgFonts(opts: LoadOgFontsOpts): Promise<OgFontDescriptor[]> {
  const out: OgFontDescriptor[] = [];
  for (const face of opts.faces) {
    const abs = path.join(opts.fontDir, face.file);
    const data = await readAsArrayBuffer(abs);
    out.push({ name: face.name, data, weight: face.weight, style: face.style });
  }
  return out;
}

export function defaultProductionFaces(): OgFontFace[] {
  return [
    { file: 'Inter-Regular.subset.ttf',       name: 'Inter',         weight: 400, style: 'normal' },
    { file: 'Inter-Bold.subset.ttf',          name: 'Inter',         weight: 700, style: 'normal' },
    { file: 'JetBrainsMono-Regular.subset.ttf', name: 'JetBrains Mono', weight: 400, style: 'normal' },
  ];
}

/** Absolute path to the production TTF/OTF directory. */
export const PRODUCTION_FONT_DIR: string = path.join(process.cwd(), 'public', 'fonts');
