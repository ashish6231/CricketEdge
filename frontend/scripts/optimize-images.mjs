import sharp from 'sharp'
import { fileURLToPath } from 'node:url'
await Promise.all(['light', 'dark'].map(theme =>
  sharp(fileURLToPath(new URL(`../src/assets/cricedge-${theme}.jpg`, import.meta.url)))
    .resize(144, 144)
    .webp({ quality: 88 })
    .toFile(fileURLToPath(new URL(`../public/brand-${theme}.webp`, import.meta.url)))))
