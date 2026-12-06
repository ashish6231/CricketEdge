import fs from 'fs';
import path from 'path';
import sharp from 'sharp';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const publicDir = path.join(__dirname, 'public');
const assetsDir = path.join(__dirname, 'src', 'assets');

const lightLogo = path.join(assetsDir, 'cricedge-light.jpg');
const darkLogo = path.join(assetsDir, 'cricedge-dark.jpg');

// Helper to assemble standard multi-size PNG-compressed ICO file
function createIco(pngBuffers) {
  const count = pngBuffers.length;
  const header = Buffer.alloc(6);
  header.writeUInt16LE(0, 0); // reserved
  header.writeUInt16LE(1, 2); // type 1 = ICO
  header.writeUInt16LE(count, 4); // count

  let currentOffset = 6 + count * 16;
  const directoryEntries = [];

  for (const item of pngBuffers) {
    const entry = Buffer.alloc(16);
    entry.writeUInt8(item.width >= 256 ? 0 : item.width, 0);
    entry.writeUInt8(item.height >= 256 ? 0 : item.height, 1);
    entry.writeUInt8(0, 2); // color count
    entry.writeUInt8(0, 3); // reserved
    entry.writeUInt16LE(1, 4); // color planes
    entry.writeUInt16LE(32, 6); // bits per pixel
    entry.writeUInt32LE(item.buffer.length, 8); // image size
    entry.writeUInt32LE(currentOffset, 12); // image offset

    directoryEntries.push(entry);
    currentOffset += item.buffer.length;
  }

  return Buffer.concat([
    header,
    ...directoryEntries,
    ...pngBuffers.map(p => p.buffer)
  ]);
}

async function writeSvgIcon(source, filename) {
  const png = await sharp(source).resize(192, 192).png().toBuffer();
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 192 192">
  <image href="data:image/png;base64,${png.toString('base64')}" width="192" height="192" />
</svg>`;
  fs.writeFileSync(path.join(publicDir, filename), svg);
}

async function main() {
  const master = await sharp(lightLogo).png({ quality: 95, compressionLevel: 8 }).toBuffer();
  fs.writeFileSync(path.join(publicDir, 'logo.png'), master);
  fs.writeFileSync(path.join(assetsDir, 'cricedge-logo.png'), master);

  const sizes = [16, 32, 48, 96, 192, 512];
  const iconSizes = await Promise.all(sizes.map(async size => ({
    width: size,
    height: size,
    buffer: await sharp(lightLogo).resize(size, size).png().toBuffer(),
  })));
  for (const { width, buffer } of iconSizes) {
    if (width >= 48) fs.writeFileSync(path.join(publicDir, `favicon-${width}x${width}.png`), buffer);
  }

  fs.writeFileSync(path.join(publicDir, 'favicon.ico'), createIco(iconSizes.slice(0, 3)));
  await Promise.all([
    writeSvgIcon(lightLogo, 'favicon.svg'),
    writeSvgIcon(darkLogo, 'favicon-dark.svg'),
    sharp(lightLogo).resize(180, 180).png().toFile(path.join(publicDir, 'apple-touch-icon.png')),
    ...[192, 512].map(async size => {
      const logoSize = Math.round(size * 0.8);
      const logo = await sharp(lightLogo).resize(logoSize, logoSize).png().toBuffer();
      await sharp({ create: { width: size, height: size, channels: 3, background: '#ffffff' } })
        .composite([{ input: logo, gravity: 'centre' }])
        .png()
        .toFile(path.join(publicDir, `icon-${size}x${size}.png`));
    }),
  ]);

  const previewLogo = await sharp(darkLogo).resize(380, 380).jpeg({ quality: 94 }).toBuffer();

  // Add stylish graphic elements & text to OG image
  const ogSvgOverlay = `<svg width="1200" height="630" viewBox="0 0 1200 630" xmlns="http://www.w3.org/2000/svg">
    <defs>
      <clipPath id="logo-frame"><ellipse cx="269" cy="307" rx="185" ry="181" /></clipPath>
    </defs>
    <!-- Subtle glow behind logo -->
    <circle cx="270" cy="315" r="220" fill="#dc2626" opacity="0.18" filter="blur(60px)" />
    <circle cx="270" cy="315" r="160" fill="#f59e0b" opacity="0.12" filter="blur(40px)" />
    <image href="data:image/jpeg;base64,${previewLogo.toString('base64')}" x="80" y="125" width="380" height="380" clip-path="url(#logo-frame)" />

    <!-- Typography on Right -->
    <g transform="translate(520, 200)">
      <!-- Live Line Badge -->
      <rect x="0" y="-30" width="140" height="34" rx="17" fill="rgba(220, 38, 38, 0.25)" stroke="#dc2626" stroke-width="1.5" />
      <circle cx="20" cy="-13" r="5" fill="#ef4444" />
      <text x="36" y="-7" fill="#fca5a5" font-family="-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif" font-size="14" font-weight="800" letter-spacing="1.5">LIVE CRICKET</text>

      <!-- Main Title -->
      <text x="0" y="65" fill="#ffffff" font-family="-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif" font-size="64" font-weight="900" letter-spacing="-1">CRIC<tspan fill="#f59e0b">EDGE</tspan></text>

      <!-- Taglines -->
      <text x="0" y="125" fill="#ffffff" font-family="-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif" font-size="28" font-weight="700">Live Cricket Analytics &amp; Toss Predictions</text>
      <text x="0" y="165" fill="#9ca3af" font-family="-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif" font-size="20" font-weight="500">Fast Ball-by-Ball Scores • Match Odds • Deep Stats</text>

      <!-- Domain Badge -->
      <g transform="translate(0, 210)">
        <rect x="0" y="0" width="220" height="44" rx="10" fill="#111827" stroke="#f59e0b" stroke-width="1.5" />
        <text x="24" y="28" fill="#fbbf24" font-family="-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif" font-size="18" font-weight="800">www.cricedge.in</text>
      </g>
    </g>
  </svg>`;

  const finalOgBuffer = await sharp({
    create: { width: 1200, height: 630, channels: 3, background: '#05070c' }
  })
    .composite([{ input: Buffer.from(ogSvgOverlay), top: 0, left: 0 }])
    .png({ quality: 90, compressionLevel: 8 })
    .toBuffer();

  fs.writeFileSync(path.join(publicDir, 'og-image.png'), finalOgBuffer);
  console.log('Saved og-image.png with new logo!');

  console.log('All icons and SEO assets generated with the new CricEdge logo!');
}

main().catch(err => {
  console.error('Error generating assets:', err);
  process.exit(1);
});
