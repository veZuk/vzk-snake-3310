import assert from 'node:assert/strict';
import { MAZES } from '../src/game/mazes.js';
import { SnakeEngine, createMemoryStorage } from '../src/game/snake-engine.js';
import { STRINGS } from '../src/i18n.js';
import {
  BONUS_SPRITES_8X4,
  FONT_5PX,
  SPLASH_SNAKE_ART,
  SPRITES_4X4,
  measureTextWidth,
} from '../src/lcd/font-5px.js';
import { LCD_HEIGHT, LCD_WIDTH, LcdRenderer } from '../src/lcd/lcd-renderer.js';

function countLitPixels(lcd) {
  let count = 0;
  for (let i = 0; i < lcd.pixels.length; i++) {
    if (lcd.pixels[i]) count += 1;
  }
  return count;
}

// 1. Verify bitmap font & sprite dimensional integrity
for (const [ch, rows] of Object.entries(FONT_5PX)) {
  assert.equal(rows.length, 5, `Glyph "${ch}" must be 5px tall`);
  const width = rows[0].length;
  assert.ok(width >= 1, `Glyph "${ch}" must be non-empty`);
  for (let r = 0; r < rows.length; r++) {
    assert.equal(rows[r].length, width, `Glyph "${ch}" row ${r} has inconsistent width`);
    assert.match(rows[r], /^[.#]+$/, `Glyph "${ch}" row ${r} contains invalid pixels`);
  }
}

function assertSpriteDims(name, sprite, expectedW, expectedH) {
  assert.equal(sprite.length, expectedH, `Sprite "${name}" height mismatch`);
  for (let r = 0; r < sprite.length; r++) {
    assert.equal(sprite[r].length, expectedW, `Sprite "${name}" row ${r} width mismatch`);
  }
}

for (const [key, val] of Object.entries(SPRITES_4X4)) {
  if (Array.isArray(val)) {
    assertSpriteDims(key, val, 4, 4);
  } else {
    for (const [subKey, sprite] of Object.entries(val)) {
      assertSpriteDims(`${key}.${subKey}`, sprite, 4, 4);
    }
  }
}

for (const [key, sprite] of Object.entries(BONUS_SPRITES_8X4)) {
  assertSpriteDims(`bonus.${key}`, sprite, 8, 4);
}

assertSpriteDims('SPLASH_SNAKE_ART', SPLASH_SNAKE_ART, 36, 14);
for (let r = 0; r < SPLASH_SNAKE_ART.length; r++) {
  assert.match(SPLASH_SNAKE_ART[r], /^[.#]+$/, `SPLASH_SNAKE_ART row ${r} contains invalid pixels`);
}

// 2. Verify all EN and RU LCD strings have direct glyphs and fit within their 84px slots
function assertStringGlyphs(label, str) {
  for (const ch of str) {
    assert.ok(ch in FONT_5PX, `Missing glyph "${ch}" in [${label}] "${str}"`);
  }
}

for (const lang of ['ru', 'en']) {
  const lcdStrings = STRINGS[lang].lcd;
  for (const [key, val] of Object.entries(lcdStrings)) {
    if (typeof val === 'string') {
      assertStringGlyphs(`${lang}.${key}`, val);
      const w = measureTextWidth(val);
      assert.ok(w <= 72, `LCD string [${lang}.${key}] "${val}" too wide (${w}px > 72px)`);
    }
  }
  for (const key of ['continue', 'newGame', 'level', 'mazes', 'topScore', 'soundOn', 'soundOff']) {
    const w = measureTextWidth(lcdStrings[key]);
    assert.ok(w <= 71, `Main menu label [${lang}.${key}] "${lcdStrings[key]}" exceeds highlight slot (${w}px > 71px)`);
  }
  assert.ok(
    measureTextWidth(lcdStrings.mute) <= 62,
    `HUD mute badge [${lang}] "${lcdStrings.mute}" risks colliding with 4-digit score`,
  );
  assert.ok(
    measureTextWidth(`${lcdStrings.scorePrefix} 9999`) <= 76,
    `Composed score line [${lang}] too wide`,
  );
  assert.ok(
    measureTextWidth(`${lcdStrings.bestPrefix} 9999`) <= 76,
    `Composed best line [${lang}] too wide`,
  );
  for (const [mazeId, name] of Object.entries(lcdStrings.mazesMap)) {
    assertStringGlyphs(`${lang}.mazesMap.${mazeId}`, name);
    const w = measureTextWidth(name);
    assert.ok(w <= 74, `LCD maze name [${lang}.${mazeId}] "${name}" too wide (${w}px > 74px)`);
    const subline = `${name} ${lcdStrings.levelShort}9`;
    assert.ok(
      measureTextWidth(subline) <= 78,
      `Composed highscore subline [${lang}.${mazeId}] "${subline}" too wide`,
    );
  }
}

for (const lang of ['ru', 'en']) {
  const lcd = new LcdRenderer(lang);
  assert.equal(lcd.pixels.length, 84 * 48);
  assert.equal(lcd.rgba.length, 84 * 48 * 4);

  const engine = new SnakeEngine({ storage: createMemoryStorage(), skipSplash: false });

  // 3. Splash screen renders non-empty pixel art
  lcd.render(engine, 0);
  assert.ok(countLitPixels(lcd) > 150, `[${lang}] Splash screen must draw logo and snake art`);

  // 4. Main menu & all submenus render cleanly without out-of-bounds issues
  engine.mode = 'menu';
  for (const screen of ['main', 'level', 'maze', 'highscore']) {
    engine.menuScreen = screen;
    if (screen === 'maze') {
      for (let i = 0; i < MAZES.length; i++) {
        engine.mazeIndex = i;
        lcd.render(engine, 0);
        assert.ok(countLitPixels(lcd) > 80, `[${lang}] Maze menu "${MAZES[i].name}" must draw preview`);

        // Verify exact mirror symmetry of wrap-around dashed border (left=20, right=63, top=12, bottom=33)
        if (!MAZES[i].solidBorder) {
          for (let x = 20; x <= 63; x++) {
            const mirrorX = 20 + (63 - x);
            assert.equal(
              lcd.getPixel(x, 12),
              lcd.getPixel(mirrorX, 12),
              `Maze "${MAZES[i].name}" top dashed border asymmetric at x=${x}`,
            );
            assert.equal(
              lcd.getPixel(x, 12),
              lcd.getPixel(x, 33),
              `Maze "${MAZES[i].name}" top/bottom dashed border mismatch at x=${x}`,
            );
          }
          for (let y = 12; y <= 33; y++) {
            const mirrorY = 12 + (33 - y);
            assert.equal(
              lcd.getPixel(20, y),
              lcd.getPixel(20, mirrorY),
              `Maze "${MAZES[i].name}" left dashed border asymmetric at y=${y}`,
            );
            assert.equal(
              lcd.getPixel(20, y),
              lcd.getPixel(63, y),
              `Maze "${MAZES[i].name}" left/right dashed border mismatch at y=${y}`,
            );
          }
        }
      }
    } else {
      lcd.render(engine, 0);
      assert.ok(countLitPixels(lcd) > 80, `[${lang}] Menu screen "${screen}" must render content`);
    }
  }

  // 4b. Main menu scrolling & scrollbar bounds (all 6 items including Continue + out-of-range index guard)
  engine.menuScreen = 'main';
  engine.hasPausedGame = true;
  for (const idx of [0, 3, 4, 5, 99, -2]) {
    engine.menuIndex = idx;
    lcd.render(engine, 0);
    assert.ok(countLitPixels(lcd) > 80, `[${lang}] Main menu scroll idx=${idx} must render cleanly`);
    // Scrollbar track spans y=9..36 at x=81; y=8 and y=37 must stay clear
    assert.equal(lcd.getPixel(81, 8), 0, `Scrollbar bled above track at idx=${idx}`);
    assert.equal(lcd.getPixel(81, 37), 0, `Scrollbar bled below track at idx=${idx}`);
  }
  engine.hasPausedGame = false;
  engine.menuIndex = 0;

  // 5. Gameplay HUD, border, snake, food, and bonus critter render cleanly
  engine.mazeIndex = 1; // Box
  engine.startNewGame();
  engine.bonus = { x: 14, y: 2, type: 'mouse', ticksLeft: 18, maxTicks: 20 };
  lcd.render(engine, 0);
  const gamePixels = countLitPixels(lcd);
  assert.ok(gamePixels > 300, `[${lang}] Gameplay frame must draw HUD, Box border, snake, food, and bonus`);

  // Check HUD divider line at row 6 spans full 84px width
  for (let x = 0; x < LCD_WIDTH; x++) {
    assert.equal(lcd.getPixel(x, 6), 1, `HUD divider missing at x=${x}`);
  }

  // Check symmetric 2px left/right HUD margins (score on left, bonus timer on right)
  assert.equal(lcd.getPixel(0, 0), 0, 'Left HUD margin x=0 must stay clear');
  assert.equal(lcd.getPixel(1, 0), 0, 'Left HUD margin x=1 must stay clear');
  assert.equal(lcd.getPixel(2, 0), 1, 'Score must start at x=2');
  let timerRightEdgeLit = false;
  for (let y = 0; y < 5; y++) {
    if (lcd.getPixel(81, y) === 1) timerRightEdgeLit = true;
    assert.equal(lcd.getPixel(82, y), 0, `Right HUD margin x=82,y=${y} must stay clear`);
    assert.equal(lcd.getPixel(83, y), 0, `Right HUD margin x=83,y=${y} must stay clear`);
  }
  assert.ok(timerRightEdgeLit, 'Bonus timer must reach x=81');

  // 6. Liquid crystal persistence ramps smoothly, returns dirty flags accurately, and guards NaN/negative dt
  const firstStepDirty = lcd.stepPersistence(0.016, false);
  assert.equal(firstStepDirty, true, 'First persistence step must report RGBA change');
  let nonZeroRgba = 0;
  for (let i = 0; i < LCD_WIDTH * LCD_HEIGHT; i++) {
    const val = lcd.rgba[i * 4];
    assert.ok(val >= 0 && val <= 255);
    assert.equal(lcd.rgba[i * 4 + 3], 255);
    if (val > 0) nonZeroRgba += 1;
  }
  assert.equal(nonZeroRgba, gamePixels);

  // While STN persistence is still converging, render() must continue returning true
  assert.equal(lcd.render(engine, 0), true);
  // After instant snap, identical static frame must report dirty === false
  assert.equal(lcd.stepPersistence(1, true), true);
  assert.equal(lcd.render(engine, 0), false, 'Settled identical frame must return dirty=false');
  assert.equal(lcd.stepPersistence(0.016, false), false, 'Settled persistence step must return changed=false');

  // NaN / negative dtSec must not poison display buffer
  lcd.stepPersistence(Number.NaN, false);
  lcd.stepPersistence(-0.5, false);
  for (let i = 0; i < LCD_WIDTH * LCD_HEIGHT; i++) {
    assert.ok(Number.isFinite(lcd.display[i]), 'display buffer must stay finite after bad dtSec');
  }

  // 6b. Snake corners, wrap-around adjacency, bulge, and dying blink visibility
  engine.mazeIndex = 0;
  engine.startNewGame();
  engine.segments = [
    { x: 0, y: 4 },
    { x: 19, y: 4 }, // wrapped horizontally across edge!
    { x: 19, y: 5 },
    { x: 18, y: 5 },
    { x: 18, y: 4 },
    { x: 17, y: 4 },
  ];
  engine.direction = 'right';
  engine.bulges = [{ x: 19, y: 5 }];
  engine.food = { x: 1, y: 4 }; // mouth open ahead
  lcd.render(engine, 0);
  const alivePixels = countLitPixels(lcd);
  engine.mode = 'dying';
  engine.dyingElapsedMs = 0;
  lcd.render(engine, 0);
  assert.equal(countLitPixels(lcd), alivePixels, 'Dying blink phase 0 shows snake');
  engine.dyingElapsedMs = 160;
  lcd.render(engine, 0);
  assert.ok(countLitPixels(lcd) < alivePixels, 'Dying blink phase 1 hides snake');

  // 7. Game over, victory, and high-score clamping (no border overflow on huge scores)
  engine.score = 125;
  engine.mode = 'gameover';
  lcd.render(engine, 0);
  assert.ok(countLitPixels(lcd) > 120);

  engine.score = 9999999;
  engine.highScore = { score: 9999999, mazeIndex: 0, level: 9 };
  lcd.render(engine, 0);
  const clampedEndPixels = new Uint8Array(lcd.pixels);
  engine.score = 9999;
  engine.highScore = { score: 9999, mazeIndex: 0, level: 9 };
  lcd.render(engine, 0);
  assert.deepEqual(clampedEndPixels, lcd.pixels, 'End screen must clamp displayed scores to 9999');

  engine.mode = 'menu';
  engine.menuScreen = 'highscore';
  engine.highScore = { score: 9999999, mazeIndex: 0, level: 9 };
  lcd.render(engine, 0);
  const clampedHsPixels = new Uint8Array(lcd.pixels);
  engine.highScore = { score: 9999, mazeIndex: 0, level: 9 };
  lcd.render(engine, 0);
  assert.deepEqual(clampedHsPixels, lcd.pixels, 'Top score screen must clamp displayed score to 9999');

  engine.mode = 'victory';
  lcd.render(engine, 0);
  assert.ok(countLitPixels(lcd) > 120);
}

console.log('check-lcd: OK (84x48 framebuffer, EN+RU Cyrillic font, sprites, symmetry, dirty flags, clamping & persistence verified)');
