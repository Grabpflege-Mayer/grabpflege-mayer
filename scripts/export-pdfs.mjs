import { mkdir, access, rename, rm } from 'node:fs/promises';
import { execFile } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { promisify } from 'node:util';
import { chromium } from 'playwright';

const execFileAsync = promisify(execFile);
const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const outputDirectory = path.join(projectRoot, 'pdf');
const defaultPages = ['index.html', 'services.html', 'about.html'];
const pages = process.argv.slice(2).length > 0 ? process.argv.slice(2) : defaultPages;
const outputNames = new Map([
  ['index.html', 'landingpage'],
  ['services.html', 'leistungen'],
  ['about.html', 'ueber-uns'],
]);
const viewports = [
  { name: 'mobile', width: 390, height: 844 },
  { name: 'desktop', width: 1440, height: 1000 },
];

async function compressPdf(pdfPath) {
  const optimizedPath = `${pdfPath}.optimized`;
  try {
    await execFileAsync('gs', [
      '-sDEVICE=pdfwrite',
      `-sOutputFile=${optimizedPath}`,
      '-dCompatibilityLevel=1.5',
      '-dPDFSETTINGS=/ebook',
      '-dColorImageResolution=300',
      '-dGrayImageResolution=300',
      '-dNOPAUSE',
      '-dBATCH',
      '-dQUIET',
      '-c',
      '<< /ColorImageDict << /QFactor 0.05 >> >> setdistillerparams',
      '-f',
      pdfPath,
    ]);
    await rename(optimizedPath, pdfPath);
  } finally {
    await rm(optimizedPath, { force: true });
  }
}

for (const pageName of pages) {
  if (path.basename(pageName) !== pageName || !pageName.endsWith('.html')) {
    throw new Error(`Pass an HTML file name from the project root: ${pageName}`);
  }
  await access(path.join(projectRoot, pageName));
}

await mkdir(outputDirectory, { recursive: true });

const browser = await chromium.launch();

try {
  for (const pageName of pages) {
    for (const viewport of viewports) {
      const page = await browser.newPage({ viewport });
      await page.emulateMedia({ media: 'screen' });
      await page.goto(pathToFileURL(path.join(projectRoot, pageName)).href, {
        waitUntil: 'domcontentloaded',
      });

      await Promise.race([
        page.evaluate(async () => {
          await document.fonts.ready;
          await Promise.all(
            [...document.images].map((image) => image.decode().catch(() => undefined)),
          );
        }),
        page.waitForTimeout(15000),
      ]);

      const documentHeight = await page.evaluate(() =>
        Math.max(document.documentElement.scrollHeight, document.body.scrollHeight),
      );
      const pdfHeight = documentHeight + 256;

      const outputPath = path.join(
        outputDirectory,
        `${outputNames.get(pageName) ?? path.basename(pageName, '.html')}-${viewport.name}.pdf`,
      );

      await page.pdf({
        path: outputPath,
        width: `${viewport.width}px`,
        height: `${pdfHeight}px`,
        printBackground: true,
        margin: { top: '0', right: '0', bottom: '0', left: '0' },
      });
      await page.close();
      if (viewport.name === 'desktop') {
        await compressPdf(outputPath);
      }
      console.log(`Created ${path.relative(projectRoot, outputPath)}`);
    }
  }
} finally {
  await browser.close();
}