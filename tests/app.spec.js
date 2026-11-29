// @ts-check
const { test, expect } = require('@playwright/test');

const MODES = ['smash', 'bubbles', 'paint', 'animals', 'music', 'peekaboo', 'colors'];

/**
 * Collect uncaught page errors and console.errors. Failures to reach the external
 * presence Worker (WebSocket / fetch to workers.dev) are expected in CI/offline and ignored.
 */
function trackErrors(page) {
  const errors = [];
  const ignorable = t => /WebSocket|workers\.dev|ERR_INTERNET_DISCONNECTED|Failed to load resource/i.test(t);
  page.on('pageerror', e => errors.push('pageerror: ' + e.message));
  page.on('console', m => { if (m.type() === 'error' && !ignorable(m.text())) errors.push('console: ' + m.text()); });
  return errors;
}

async function startPlay(page) {
  await page.goto('/play.html');
  await page.locator('#start').click();
  await expect(page.locator('#start')).toBeHidden();
  // headless browsers may refuse/exit fullscreen and show the resume screen; dismiss it
  await page.evaluate(() => { document.getElementById('resumeScreen').style.display = 'none'; });
}

async function openParentMenu(page) {
  const box = await page.locator('#holdzone').boundingBox();
  await page.mouse.move(box.x + 20, box.y + 20);
  await page.mouse.down();
  await page.waitForTimeout(2200);
  await page.mouse.up();
  await expect(page.locator('#panel')).toBeVisible();
}

test.describe('site pages', () => {
  test('landing renders, links to the app, no errors', async ({ page }) => {
    const errors = trackErrors(page);
    await page.goto('/');
    await expect(page).toHaveTitle(/TinyTaps/);
    await expect(page.locator('#heroTitle')).toContainText('TinyTaps');
    await expect(page.locator('#heroCta')).toHaveAttribute('href', 'play.html');
    await expect(page.locator('.mode-card')).toHaveCount(7);
    expect(errors).toEqual([]);
  });

  for (const [path, title] of [['/tips.html', /Tips/], ['/about.html', /About/]]) {
    test(`${path} renders without errors`, async ({ page }) => {
      const errors = trackErrors(page);
      await page.goto(path);
      await expect(page).toHaveTitle(title);
      await expect(page.locator('h1')).toBeVisible();
      expect(errors).toEqual([]);
    });
  }

  test('clean URLs serve the same pages', async ({ request }) => {
    for (const p of ['/play', '/tips', '/about']) {
      const res = await request.get(p, { maxRedirects: 0 });
      expect(res.status(), p).toBe(200);
      expect(await res.text()).toContain('<title>');
    }
  });

  test('no internal link is broken', async ({ page, request }) => {
    for (const p of ['/', '/tips.html', '/about.html', '/play.html']) {
      await page.goto(p);
      const hrefs = await page.$$eval('a[href]', as => as.map(a => a.getAttribute('href')));
      for (const h of hrefs) {
        if (!h || /^(https?:|mailto:|#|tel:)/.test(h)) continue;
        const res = await request.get(new URL(h, page.url()).pathname);
        expect(res.ok(), `${p} -> ${h}`).toBeTruthy();
      }
    }
  });

  test('share falls back to copying the current site URL (not a hard-coded domain)', async ({ page }) => {
    await page.goto('/');
    await page.evaluate(() => {
      Object.defineProperty(navigator, 'share', { value: undefined });
      // @ts-ignore
      window.__copied = null;
      // @ts-ignore
      Object.defineProperty(navigator, 'clipboard', { value: { writeText: async t => { window.__copied = t; } } });
      window.alert = () => {};
    });
    await page.locator('#btnShare').click();
    // @ts-ignore
    await expect.poll(() => page.evaluate(() => window.__copied)).toBe(new URL(page.url()).origin + '/');
  });

  test('fonts load via <link>, never CSS @import (Chrome mis-parses @import split across CDN chunks)', async ({ page, request }) => {
    for (const p of ['/index.html', '/play.html', '/tips.html', '/about.html']) {
      expect(await (await request.get(p)).text(), p).not.toMatch(/@import/);
    }
    await page.goto('/');
    await expect.poll(() => page.evaluate(async () => { await document.fonts.ready; return document.fonts.check('16px Inter'); }),
      { timeout: 10000 }).toBe(true);
  });

  test('manifest and icons are served', async ({ request }) => {
    const m = await request.get('/manifest.json');
    expect(m.ok()).toBeTruthy();
    const json = await m.json();
    expect(json.start_url).toBe('/play.html');
    for (const icon of json.icons) expect((await request.get('/' + icon.src)).ok()).toBeTruthy();
    expect((await request.get('/og-image.png')).ok()).toBeTruthy();
  });
});

test.describe('play app', () => {
  test('start overlay dismisses, counter appears', async ({ page }) => {
    const errors = trackErrors(page);
    await startPlay(page);
    await expect(page.locator('#liveCounter')).toBeVisible();
    expect(errors).toEqual([]);
  });

  test('parent menu needs a 2s hold, a quick tap does not open it', async ({ page }) => {
    await startPlay(page);
    await page.locator('#holdzone').click();
    await expect(page.locator('#panel')).toBeHidden();
    await openParentMenu(page);
    await expect(page.locator('#panel button.mode')).toHaveCount(7);
    await page.locator('#btnClose').click();
    await expect(page.locator('#panel')).toBeHidden();
  });

  for (const mode of MODES) {
    test(`mode "${mode}" handles taps, drags and keys without errors`, async ({ page }) => {
      const errors = trackErrors(page);
      await startPlay(page);
      await openParentMenu(page);
      await page.locator(`#panel button.mode[data-mode="${mode}"]`).click();
      await expect(page.locator('#panel')).toBeHidden();
      await expect(page.locator(`#panel button.mode[data-mode="${mode}"]`)).toHaveClass(/active/);
      await page.evaluate(() => { document.getElementById('resumeScreen').style.display = 'none'; });

      const vp = page.viewportSize();
      for (let i = 0; i < 6; i++) await page.mouse.click(vp.width * (0.3 + i * 0.08), vp.height * 0.5);
      await page.mouse.move(vp.width * 0.3, vp.height * 0.4);
      await page.mouse.down();
      await page.mouse.move(vp.width * 0.7, vp.height * 0.6, { steps: 10 });
      await page.mouse.up();
      await page.keyboard.press('a');
      await page.keyboard.press('7');
      await page.waitForTimeout(300); // let a few frames render
      expect(errors).toEqual([]);
    });
  }

  test('25 taps trigger the celebration and count smashes', async ({ page }) => {
    await startPlay(page);
    for (let i = 0; i < 25; i++) await page.mouse.click(300 + (i % 5) * 10, 300);
    expect(await page.evaluate(() => tapCount)).toBe(25);
    expect(await page.evaluate(() => cheer !== null)).toBeTruthy();
    await expect(page.locator('#liveCounter')).toContainText('25');
  });

  test('End Session shows the smash report with the score and site URL', async ({ page }) => {
    await startPlay(page);
    for (let i = 0; i < 12; i++) await page.mouse.click(300, 300 + i);
    await openParentMenu(page);
    await page.locator('#btnEndSession').click();
    await expect(page.locator('#report')).toBeVisible();
    await expect(page.locator('#stScore')).toContainText('12');
    await expect(page.locator('#stChaos')).toHaveText('Medium chaos');
    const text = await page.evaluate(() => reportText());
    expect(text).toContain(new URL(page.url()).origin + '/');
    expect(text).not.toContain('tinytaps.com');
    await page.locator('#btnKeepSmashing').click();
    await expect(page.locator('#report')).toBeHidden();
  });

  test('screen-time limit puts TinyTaps to sleep', async ({ page }) => {
    await startPlay(page);
    // simulate an expired 5-minute limit
    await page.evaluate(() => { screenTimeLimit = 5; sessionStart = Date.now() - 6 * 60 * 1000; });
    await expect(page.locator('#sleepyScreen')).toBeVisible();
    // taps no longer play while sleeping
    const before = await page.evaluate(() => tapCount);
    await page.mouse.click(400, 400);
    expect(await page.evaluate(() => tapCount)).toBe(before);
  });

  test('animal catalog: 40+ unique animals, names, sounds, no ZWJ emoji', async ({ page }) => {
    await page.goto('/play.html');
    const list = await page.evaluate(() => ANIMALS);
    expect(list.length).toBeGreaterThanOrEqual(40);
    expect(new Set(list.map(a => a[0])).size).toBe(list.length);
    expect(new Set(list.map(a => a[1])).size).toBe(list.length);
    for (const [e, name, sound] of list) {
      expect(e).not.toContain('‍'); // ZWJ sequences render as 2 glyphs on older devices
      expect(name).toMatch(/^[A-Z][a-z]+$/);
      expect(sound.length).toBeGreaterThan(2);
    }
  });

  test('peekaboo reveals and names who is hiding', async ({ page }) => {
    await startPlay(page);
    await page.evaluate(() => {
      voiceOn = true; window.__said = [];
      speechSynthesis.speak = u => window.__said.push(u.text);
      setMode('peekaboo');
    });
    const hider = await page.evaluate(() => peek);
    expect(hider.revealed).toBe(false);
    expect(await page.evaluate(() => ANIMAL_BY_EMOJI[peek.e][1])).toBe(hider.name);
    await page.mouse.click(300, 300);
    expect(await page.evaluate(() => peek.revealed)).toBe(true);
    const said = await page.evaluate(() => window.__said.join(' | '));
    expect(said).toContain("Peekaboo! It's " + (/^[AEIOU]/.test(hider.name) ? 'an ' : 'a ') + hider.name + '!');
    // next tap hides a different animal
    await page.mouse.click(300, 300);
    const next = await page.evaluate(() => peek);
    expect(next.revealed).toBe(false);
    expect(next.e).not.toBe(hider.e);
  });

  test('animals mode shows every animal before repeating', async ({ page }) => {
    await startPlay(page);
    const seen = await page.evaluate(() => {
      setMode('animals'); const out = [];
      for (let i = 0; i < ANIMALS.length; i++) { MODES.animals.down(); out.push(animal.e); }
      return out;
    });
    expect(new Set(seen).size).toBe(seen.length);
  });

  test('smash extras include animals with spoken names', async ({ page }) => {
    await page.goto('/play.html');
    const ok = await page.evaluate(() =>
      ANIMALS.every(a => SMASH_EXTRAS.includes(a[0]) && EMOJI_NAMES[a[0]] === a[1]));
    expect(ok).toBe(true);
  });

  test('canvas text uses a real pixel font size (regression: CSS clamp() is invalid in ctx.font)', async ({ page }) => {
    await page.goto('/play.html');
    const font = await page.evaluate(() => { ctx.font = cfont(40, 9, 90, true); return ctx.font; });
    expect(font).toMatch(/^bold \d+px sans-serif$/);
    const px = Number(font.match(/(\d+)px/)[1]);
    expect(px).toBeGreaterThanOrEqual(40);
    expect(px).toBeLessThanOrEqual(90);
    // and no raw clamp() font strings remain in the source
    const src = await (await page.request.get('/play.html')).text();
    expect(src).not.toMatch(/font\s*=\s*['"][^'"]*clamp\(/);
  });

  test('child name, sound and voice settings persist across reloads', async ({ page }) => {
    await startPlay(page);
    await openParentMenu(page);
    await page.locator('#childName').fill('Saathvik');
    await expect(page.locator('#btnSound')).toHaveText(/Sound: on/);
    await page.locator('#btnSound').click();
    await expect(page.locator('#btnSound')).toHaveText(/Sound: off/);
    await page.locator('#btnVoice').click();
    await expect(page.locator('#btnVoice')).toHaveText(/Voice: off/);
    await page.reload();
    await expect(page.locator('#childName')).toHaveValue('Saathvik');
    await expect(page.locator('#btnSound')).toHaveText(/Sound: off/);
    await expect(page.locator('#btnVoice')).toHaveText(/Voice: off/);
  });
});

test.describe('PWA', () => {
  test('service worker installs and every page works offline', async ({ page, context, browserName }) => {
    test.skip(browserName !== 'chromium', 'offline SW check is chromium-only');
    await page.goto('/play.html');
    await page.evaluate(async () => { await navigator.serviceWorker.ready; });
    await page.reload();
    await page.waitForFunction(() => !!navigator.serviceWorker.controller);
    await context.setOffline(true);
    for (const p of ['/play.html', '/play', '/', '/tips', '/about.html']) {
      await page.goto(p);
      await expect(page.locator('body'), p).toContainText('TinyTaps');
    }
    await page.goto('/play.html');
    await expect(page.locator('#start')).toBeVisible();
    await context.setOffline(false);
  });
});
