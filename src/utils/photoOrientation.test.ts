import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import {
  PORTRAIT_CARD_CLASSES,
  computeAspectRatio,
  computeLandscapeAspectRatio,
  detectPhotoOrientation,
  getLandscapeCardWidthExpression,
  getPhotoCardWidthExpression,
} from './photoOrientation';

describe('photoOrientation', () => {
  it('classifies portrait, square, landscape, and missing dimensions accurately', () => {
    assert.equal(detectPhotoOrientation(undefined, undefined), 'portrait');
    assert.equal(detectPhotoOrientation(0, 0), 'portrait');
    assert.equal(detectPhotoOrientation(800, 1200), 'portrait');
    assert.equal(detectPhotoOrientation(1000, 1000), 'square');
    assert.equal(detectPhotoOrientation(1600, 900), 'landscape');
    assert.equal(detectPhotoOrientation(4000, 3000), 'landscape');
  });

  it('computes safe natural aspect ratios without aggressive landscape clamping', () => {
    assert.equal(computeAspectRatio(0, 1000), null);
    assert.equal(computeAspectRatio(1000, 1000), 1);
    assert.equal(computeAspectRatio(1600, 900), 1.7778);
    assert.equal(computeAspectRatio(6000, 1000), 4);

    assert.equal(computeLandscapeAspectRatio(800, 1200), null);
    assert.equal(computeLandscapeAspectRatio(1000, 1000), null);
    assert.equal(computeLandscapeAspectRatio(1600, 1200), 1.3333);
    assert.equal(computeLandscapeAspectRatio(2100, 900), 2.3333);
    assert.equal(computeLandscapeAspectRatio(6000, 1000), 4);
  });

  it('returns uncapped landscape width expressions, exact square width, and portrait class sizing', () => {
    const landscapeExpr = getLandscapeCardWidthExpression(2.3333);
    assert.equal(landscapeExpr, 'calc((var(--card-frame-h) - 18px) * 2.3333 + 18px)');
    assert.equal(landscapeExpr.includes('86vw'), false);
    assert.equal(landscapeExpr.includes('660px'), false);

    assert.equal(getPhotoCardWidthExpression(800, 1200), null);
    assert.equal(getPhotoCardWidthExpression(1000, 1000), 'var(--card-frame-h)');
    assert.equal(
      getPhotoCardWidthExpression(1600, 900),
      'calc((var(--card-frame-h) - 18px) * 1.7778 + 18px)',
    );
    assert.match(PORTRAIT_CARD_CLASSES, /w-\[82vw\]/);
    assert.match(PORTRAIT_CARD_CLASSES, /max-w-\[328px\]/);
  });
});

describe('onDemandIntroOverlay', () => {
  it('opens directly to the main page, fades out only on user action, uses gear icon, and swaps to EB Garamond Italic', async () => {
    const introPath = path.resolve(process.cwd(), 'src/components/IntroScreen.tsx');
    const appPath = path.resolve(process.cwd(), 'src/App.tsx');
    const mastheadPath = path.resolve(process.cwd(), 'src/components/EditorialMasthead.tsx');
    const indexHtmlPath = path.resolve(process.cwd(), 'index.html');
    const cssPath = path.resolve(process.cwd(), 'src/index.css');
    const backupPath = path.resolve(process.cwd(), 'src/security/backupCrypto.ts');

    const introSource = fs.readFileSync(introPath, 'utf8');
    const appSource = fs.readFileSync(appPath, 'utf8');
    const mastheadSource = fs.readFileSync(mastheadPath, 'utf8');
    const indexHtml = fs.readFileSync(indexHtmlPath, 'utf8');
    const cssSource = fs.readFileSync(cssPath, 'utf8');
    const backupSource = fs.readFileSync(backupPath, 'utf8');

    // App starts with overlay closed and uses three-state fade lifecycle
    assert.match(appSource, /useState<'closed' \| 'open' \| 'closing'>\('closed'\)/);
    assert.equal(appSource.includes('shouldSkipIntro'), false);
    assert.match(appSource, /INTRO_PORTRAIT_SRC/);
    assert.match(appSource, /setPrivacySheetTab\('settings'\)/);

    // Header block triggers the overlay and right icon is a Settings gear (no Lock icon)
    assert.match(mastheadSource, /data-testid="masthead-intro-trigger"/);
    assert.match(mastheadSource, /onClick=\{onReturnToIntro\}/);
    assert.match(mastheadSource, /<Settings\b/);
    assert.equal(mastheadSource.includes('<Lock'), false);

    // Overlay fades out smoothly on tap/Escape with zero auto-close timers or progress bar
    assert.match(introSource, /role="dialog"/);
    assert.match(introSource, /aria-modal="true"/);
    assert.match(introSource, /animate-intro-exit/);
    assert.match(introSource, /pointer-events-none/);
    assert.match(introSource, /if \(!isClosing\) \{\s*return;\s*\}/);
    assert.equal(introSource.includes('setInterval'), false);
    assert.equal(introSource.includes('progressbar'), false);
    assert.equal(introSource.includes('INTRO_HOLD_MS'), false);
    assert.equal(introSource.includes('Entrar al álbum'), false);

    // Voluta Script primary stack backed by Google Fonts WindSong Medium (weight 500, natural slant)
    assert.match(indexHtml, /WindSong:wght@400;500/);
    assert.equal(indexHtml.includes('La+Belle+Aurore'), false);
    assert.match(cssSource, /--font-hand:\s*"Voluta Script",\s*"WindSong"/);
    assert.match(cssSource, /\.font-handwritten\s*\{[\s\S]*font-style:\s*normal;[\s\S]*font-weight:\s*500;/);
    assert.equal(cssSource.includes('La Belle Aurore'), false);

    const quoteSource = fs.readFileSync(
      path.resolve(process.cwd(), 'src/components/QuotationSlot.tsx'),
      'utf8',
    );
    const favSource = fs.readFileSync(
      path.resolve(process.cwd(), 'src/components/FavoritesView.tsx'),
      'utf8',
    );
    assert.match(quoteSource, /text-\[30px\] sm:text-\[33px\]/);
    assert.match(mastheadSource, /font-handwritten/);
    assert.equal(mastheadSource.includes('Un cuaderno privado de luz serena'), false);
    assert.match(introSource, /Para Rosana, mi hermana más cercana\./);
    assert.match(introSource, /Para los que estuvieron, para los que están y para los que estarán\./);
    assert.match(introSource, /¡Te quiero Rosanita de mi corazón!/);
    assert.equal(introSource.includes('Álbum fotográfico privado'), false);
    assert.equal(introSource.includes('<h1'), false);
    assert.match(introSource, /clamp\(1\.6rem,5\.4vw,2rem\)/);
    assert.match(favSource, /text-\[27px\] sm:text-\[30px\]/);

    // Custom welcome portrait is strictly local (excluded from encrypted backups)
    const { WELCOME_PORTRAIT_PREF_KEY, validateWelcomeImageFile } = await import('./welcomePortrait');
    assert.equal(backupSource.includes(WELCOME_PORTRAIT_PREF_KEY), false);
    assert.equal(validateWelcomeImageFile({ type: 'image/jpeg', name: 'r.jpg', size: 1024 }).ok, true);
    assert.equal(validateWelcomeImageFile({ type: 'application/pdf', name: 'doc.pdf', size: 1024 }).ok, false);
    assert.equal(validateWelcomeImageFile({ type: 'image/png', name: 'empty.png', size: 0 }).ok, false);
    assert.equal(
      validateWelcomeImageFile({ type: 'image/jpeg', name: 'huge.jpg', size: 20 * 1024 * 1024 }).ok,
      false,
    );
  });
});

