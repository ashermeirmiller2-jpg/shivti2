import fs from 'node:fs';
import path from 'node:path';

const distDir = path.resolve(process.cwd(), 'dist');

const aliases = [
  ['rabbis/[id].html', 'rabbis/_id.html'],
  ['categories/[id].html', 'categories/_id.html'],
  ['collections/[id].html', 'collections/_id.html'],
  ['recordings/[id].html', 'recordings/_id.html'],
  ['[hotline].html', '_hotline.html'],
];

for (const [sourceRel, targetRel] of aliases) {
  const sourcePath = path.join(distDir, sourceRel);
  const targetPath = path.join(distDir, targetRel);
  if (fs.existsSync(sourcePath)) {
    fs.copyFileSync(sourcePath, targetPath);
  }
}
