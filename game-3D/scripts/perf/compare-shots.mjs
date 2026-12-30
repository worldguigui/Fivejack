/**
 * 截图像素对比（视觉回归判定）：
 * PowerShell + System.Drawing，像素循环用内联 C#（比 PS 循环快约 50 倍）。
 * 输出差异像素数、最大差值、平均差值与差异热点区域（80×80 宏块）。
 * 用法：node scripts/perf/compare-shots.mjs <dirA> <dirB> [阈值(0~765, 默认 24)]
 */
import { execSync } from 'node:child_process'
import { readdirSync, existsSync, mkdirSync, writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import path from 'node:path'

const dirA = path.resolve(process.argv[2] ?? '')
const dirB = path.resolve(process.argv[3] ?? '')
const THRESHOLD = Number(process.argv[4] ?? 24)
if (!dirA || !dirB) { console.error('用法: node compare-shots.mjs <dirA> <dirB> [阈值]'); process.exit(1) }

function comparePng(pa, pb, threshold) {
  const paQ = pa.replaceAll("'", "''")
  const pbQ = pb.replaceAll("'", "''")
  const script = `$ProgressPreference='SilentlyContinue'
$src = @'
using System;
using System.Drawing;
using System.Drawing.Imaging;
using System.Runtime.InteropServices;
using System.Collections.Generic;
using System.Linq;
public static class PngDiff {
  public static string Compare(string pa, string pb, int threshold) {
    Bitmap ba = new Bitmap(pa);
    Bitmap bb = new Bitmap(pb);
    if (ba.Width != bb.Width || ba.Height != bb.Height)
      return string.Format("RESULT sizeMismatch {0}x{1} vs {2}x{3}", ba.Width, ba.Height, bb.Width, bb.Height);
    Rectangle rect = new Rectangle(0, 0, ba.Width, ba.Height);
    PixelFormat fmt = PixelFormat.Format32bppArgb;
    BitmapData da = ba.LockBits(rect, ImageLockMode.ReadOnly, fmt);
    BitmapData db = bb.LockBits(rect, ImageLockMode.ReadOnly, fmt);
    int bytes = Math.Abs(da.Stride) * da.Height;
    byte[] bufA = new byte[bytes];
    byte[] bufB = new byte[bytes];
    Marshal.Copy(da.Scan0, bufA, 0, bytes);
    Marshal.Copy(db.Scan0, bufB, 0, bytes);
    ba.UnlockBits(da); bb.UnlockBits(db);
    int w = ba.Width, h = ba.Height;
    long diffCount = 0, sumDiff = 0; int maxDiff = 0;
    Dictionary<string, long> blocks = new Dictionary<string, long>();
    for (int y = 0; y < h; y++) {
      int row = y * da.Stride;
      int by = y / 80;
      for (int x = 0; x < w; x++) {
        int i = row + x * 4;
        int d = Math.Abs(bufA[i] - bufB[i]) + Math.Abs(bufA[i+1] - bufB[i+1]) + Math.Abs(bufA[i+2] - bufB[i+2]);
        if (d > threshold) {
          diffCount++; sumDiff += d;
          if (d > maxDiff) maxDiff = d;
          string bk = (x / 80).ToString() + "_" + by.ToString();
          long cur; blocks.TryGetValue(bk, out cur);
          blocks[bk] = cur + 1;
        }
      }
    }
    ba.Dispose(); bb.Dispose();
    var hot = new List<string>(blocks.OrderByDescending(kv => kv.Value).Take(12).Select(kv => kv.Key + ":" + kv.Value));
    double mean = diffCount > 0 ? Math.Round((double)sumDiff / diffCount, 1) : 0;
    return string.Format("RESULT diff={0} max={1} mean={2} hot={3}", diffCount, maxDiff, mean, string.Join(",", hot));
  }
}
'@
Add-Type -TypeDefinition $src -ReferencedAssemblies System.Drawing
[PngDiff]::Compare('${paQ}', '${pbQ}', ${threshold})
`
  const b64 = Buffer.from(script, 'utf16le').toString('base64')
  return execSync(`powershell -NoProfile -EncodedCommand ${b64}`, { encoding: 'utf8' })
    .split('\n').filter((l) => l.startsWith('RESULT')).join('').trim()
}

const files = readdirSync(dirA).filter((f) => f.endsWith('.png')).sort()
const results = {}
let totalDiff = 0
for (const f of files) {
  const pb = path.join(dirB, f)
  if (!existsSync(pb)) { console.log(`${f}: B 侧缺失`); results[f] = { missing: true }; continue }
  const out = comparePng(path.join(dirA, f), pb, THRESHOLD)
  const m = out.match(/RESULT diff=(\d+) max=(\d+) mean=([\d.]+) hot=(.*)/)
  if (!m) { console.log(`${f}: 解析失败 → ${out.slice(0, 160)}`); results[f] = { parseError: out }; continue }
  const r = { diffPixels: +m[1], maxChannelSumDiff: +m[2], meanDiff: +m[3], hotBlocks: m[4] }
  results[f] = r
  totalDiff += r.diffPixels
  const pct = ((r.diffPixels / (1440 * 860)) * 100).toFixed(3)
  console.log(`${f}: diff=${r.diffPixels} (${pct}%) max=${r.maxChannelSumDiff} mean=${r.meanDiff} hot=[${r.hotBlocks}]`)
}
console.log(`\n总差异像素: ${totalDiff}  (阈值=单像素 RGB 差值和 > ${THRESHOLD})`)

const outDir = fileURLToPath(new URL('./results/', import.meta.url))
mkdirSync(outDir, { recursive: true })
writeFileSync(path.join(outDir, 'visual-compare-latest.json'), JSON.stringify({ dirA, dirB, threshold: THRESHOLD, results, totalDiff }, null, 2))
