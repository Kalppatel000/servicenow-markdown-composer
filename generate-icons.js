/**
 * Generate PNG icons from SVG
 * Converts icon.svg to 16x16, 48x48, and 128x128 PNG files
 */

const sharp = require('sharp');
const fs = require('fs');
const path = require('path');

const svgPath = path.join(__dirname, 'assets', 'icons', 'icon.svg');
const outputDir = path.join(__dirname, 'assets', 'icons');

const sizes = [16, 48, 128];

async function generateIcons() {
  console.log('Reading SVG file...');
  const svgBuffer = fs.readFileSync(svgPath);

  console.log('Generating PNG icons...');

  for (const size of sizes) {
    const outputPath = path.join(outputDir, `icon${size}.png`);

    try {
      await sharp(svgBuffer)
        .resize(size, size, {
          fit: 'contain',
          background: { r: 0, g: 0, b: 0, alpha: 0 }
        })
        .png()
        .toFile(outputPath);

      console.log(`✓ Created icon${size}.png (${size}x${size})`);
    } catch (error) {
      console.error(`✗ Failed to create icon${size}.png:`, error.message);
    }
  }

  console.log('\nAll icons generated successfully!');
}

generateIcons().catch(error => {
  console.error('Error generating icons:', error);
  process.exit(1);
});
