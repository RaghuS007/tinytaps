// @ts-check
const { test, expect } = require('@playwright/test');

const GUIDES = ['/baby-keyboard-smash.html', '/toddler-typing-game.html', '/toddler-games-offline.html', '/lock-screen-for-toddler.html', '/keyboard-play-with-your-toddler.html', '/screen-time-for-toddlers.html'];
const MODES = ['smash', 'bubbles', 'paint', 'animals', 'music', 'peekaboo', 'colors', 'memory', 'shapes', 'xylophone'];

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
    await expect(page.locator('.mode-card')).toHaveCount(MODES.length);
    expect(errors).toEqual([]);
  });

  test('landing shows kids smashing right now and total keys smashed', async ({ page }) => {
    await page.route(/workers\.dev\/count/, r => r.fulfill({
      json: { count: 1, total: 98765 }, headers: { 'Access-Control-Allow-Origin': '*' },
    }));
    await page.goto('/');
    await expect(page.locator('#liveBadge .live-chip')).toHaveText([
      '🟢 1 kid is smashing keyboards right now', '⌨️ 98,765 keys smashed',
    ]);
  });

  for (const [path, title] of [['/games.html', /Games/], ['/tips.html', /Tips/], ['/about.html', /About/], ...GUIDES.map(g => [g, /TinyTaps/])]) {
    test(`${path} renders without errors`, async ({ page }) => {
      const errors = trackErrors(page);
      await page.goto(path);
      await expect(page).toHaveTitle(title);
      await expect(page.locator('h1')).toBeVisible();
      expect(errors).toEqual([]);
    });
  }

  test('games page lists every mode and each card opens that mode', async ({ page }) => {
    const errors = trackErrors(page);
    await page.goto('/games.html');
    const cards = page.locator('.game-card');
    await expect(cards).toHaveCount(MODES.length);
    expect(await cards.evaluateAll(as => as.map(a => a.dataset.mode))).toEqual(MODES);
    await page.locator('.game-card[data-mode="shapes"]').click();
    await expect(page).toHaveURL(/play\.html\?mode=shapes$/);
    expect(await page.evaluate(() => mode)).toBe('shapes');
    expect(errors).toEqual([]);
  });

  test('unknown ?mode= falls back to smash', async ({ page }) => {
    for (const bad of ['nope', 'toString', '']) {
      await page.goto('/play.html?mode=' + bad);
      expect(await page.evaluate(() => mode), bad).toBe('smash');
    }
  });

  test('SEO: one canonical + h1 per page, social tags, valid JSON-LD', async ({ page }) => {
    const pages = { '/': '/', '/games.html': '/games.html', '/play.html': '/play.html', '/tips.html': '/tips.html', '/about.html': '/about.html', ...Object.fromEntries(GUIDES.map(g => [g, g])) };
    for (const [p, canon] of Object.entries(pages)) {
      await page.goto(p);
      const seo = await page.evaluate(() => ({
        canon: [...document.querySelectorAll('link[rel=canonical]')].map(l => l.getAttribute('href')),
        h1: document.querySelectorAll('h1').length,
        desc: document.querySelector('meta[name=description]')?.content || '',
        og: ['og:title', 'og:description', 'og:image', 'og:url'].map(k => document.querySelectorAll(`meta[property="${k}"]`).length),
        ld: [...document.querySelectorAll('script[type="application/ld+json"]')].map(s => s.textContent),
      }));
      expect(seo.canon, p).toEqual(['https://playtinytaps.com' + canon]);
      expect(seo.h1, p).toBe(1);
      expect(seo.desc.length, p).toBeGreaterThan(50);
      expect(seo.og, p).toEqual([1, 1, 1, 1]);
      for (const j of seo.ld) expect(() => JSON.parse(j), p).not.toThrow();
    }
  });

  test('robots.txt and sitemap.xml are served and list every page', async ({ request }) => {
    const robots = await request.get('/robots.txt');
    expect(robots.ok()).toBeTruthy();
    expect(await robots.text()).toContain('Sitemap: https://playtinytaps.com/sitemap.xml');
    const map = await (await request.get('/sitemap.xml')).text();
    for (const p of ['/', '/games.html', '/play.html', '/tips.html', '/about.html', ...GUIDES])
      expect(map, p).toContain('<loc>https://playtinytaps.com' + p + '</loc>');
  });

  test('home FAQ structured data matches the visible FAQ', async ({ page }) => {
    await page.goto('/');
    const faq = await page.evaluate(() => {
      const ld = [...document.querySelectorAll('script[type="application/ld+json"]')]
        .map(s => JSON.parse(s.textContent)).find(d => d['@type'] === 'FAQPage');
      return {
        ld: ld.mainEntity.map(q => [q.name, q.acceptedAnswer.text]),
        shown: [...document.querySelectorAll('.faq-item')].map(d =>
          [d.querySelector('summary').textContent.trim(), d.querySelector('.faq-answer').textContent.trim()]),
      };
    });
    expect(faq.ld.map(q => q[0])).toEqual(faq.shown.map(q => q[0]));
    for (let i = 0; i < faq.ld.length; i++) expect(faq.shown[i][1], faq.ld[i][0]).toBe(faq.ld[i][1]);
  });

  test('every guide is linked from the Tips page', async ({ page }) => {
    await page.goto('/tips.html');
    const hrefs = await page.$$eval('a.guide-card', as => as.map(a => '/' + a.getAttribute('href')));
    for (const g of GUIDES) expect(hrefs, g).toContain(g);
  });

  test('every content page has a working mobile menu', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 800 });
    for (const p of ['/', '/games.html', '/tips.html', '/about.html', ...GUIDES]) {
      await page.goto(p);
      const burger = page.locator('#hamburger');
      await expect(burger, p).toBeVisible();
      const firstLink = page.locator('#siteNav .nav-links a').first();
      await expect(firstLink, p).toBeHidden();         // links hidden until opened
      await burger.click();
      await expect(page.locator('#siteNav'), p).toHaveClass(/open/);
      await expect(firstLink, p).toBeVisible();          // links revealed
    }
  });

  test('clean URLs serve the same pages', async ({ request }) => {
    for (const p of ['/play', '/games', '/tips', '/about']) {
      const res = await request.get(p, { maxRedirects: 0 });
      expect(res.status(), p).toBe(200);
      expect(await res.text()).toContain('<title>');
    }
  });

  test('no internal link is broken', async ({ page, request }) => {
    for (const p of ['/', '/games.html', '/tips.html', '/about.html', '/play.html', ...GUIDES]) {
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
    for (const p of ['/index.html', '/play.html', '/games.html', '/tips.html', '/about.html', ...GUIDES]) {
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
    await expect(page.locator('#panel button.mode')).toHaveCount(MODES.length);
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

  test('taps are sent to the presence worker in batches; parent menu shows kids now and keys smashed', async ({ page }) => {
    test.setTimeout(40000);
    const sent = [];
    await page.routeWebSocket(/workers\.dev\/ws/, ws => {
      ws.send(JSON.stringify({ count: 3, total: 12345 }));
      ws.onMessage(m => sent.push(JSON.parse(String(m))));
    });
    await startPlay(page);
    for (let i = 0; i < 5; i++) await page.mouse.click(300 + i * 10, 300);
    await expect.poll(() => sent, { timeout: 15000 }).toEqual([{ taps: 5 }]);
    await openParentMenu(page);
    await expect(page.locator('#live')).toHaveText('🟢 3 kids smashing keyboards right now · ⌨️ 12,345 keys smashed');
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
    expect(text).not.toMatch(/(^|[^a-z])tinytaps\.com/); // old hard-coded domain (playtinytaps.com is fine)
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

  test('memory: a matching pair stays up, a mismatch flips back, a full board celebrates', async ({ page }) => {
    await startPlay(page);
    await page.evaluate(() => { childAge = 'toddler'; setMode('memory'); });
    const centers = await page.evaluate(() => memRects().map(r => [r.x + r.s / 2, r.y + r.s / 2]));
    const emojis = await page.evaluate(() => mem.cards.map(c => c.a[0]));
    expect(emojis).toHaveLength(6);
    const tap = i => page.mouse.click(centers[i][0], centers[i][1]);
    // mismatch
    const other = emojis.findIndex(e => e !== emojis[0]);
    await tap(0); await tap(other);
    expect(await page.evaluate(() => mem.lock)).toBe(true);
    await expect.poll(() => page.evaluate(() => mem.cards.filter(c => c.up).length)).toBe(0);
    // match everything
    const done = new Set();
    for (let i = 0; i < emojis.length; i++) {
      if (done.has(i)) continue;
      const j = emojis.findIndex((e, k) => k !== i && e === emojis[i]);
      await tap(i); await tap(j); done.add(i); done.add(j);
    }
    expect(await page.evaluate(() => mem.cards.every(c => c.done))).toBe(true);
    expect(await page.evaluate(() => cheer !== null)).toBe(true);
  });

  test('shapes: dropping on the right hole places it, the wrong hole sends it home', async ({ page }) => {
    await startPlay(page);
    await page.evaluate(() => { childAge = 'toddler'; setMode('shapes'); });
    const drag = async (from, to) => {
      await page.mouse.move(from.x, from.y); await page.mouse.down();
      await page.mouse.move(to.x, to.y, { steps: 8 }); await page.mouse.up();
    };
    const geo = () => page.evaluate(() => { const L = shapeLayout();
      return sb.pieces.map(p => ({ kind: p.k[0], placed: p.placed, at: L.pos(p), home: L.hole(p.k) })); });
    let g = await geo();
    const wrong = g.find(p => p.kind !== g[0].kind).home;
    await drag(g[0].at, wrong);
    expect((await geo())[0].placed).toBe(false);
    for (let i = 0; i < g.length; i++) { const p = (await geo())[i]; await drag(p.at, p.home); }
    expect((await geo()).every(p => p.placed)).toBe(true);
    expect(await page.evaluate(() => cheer !== null)).toBe(true);
  });

  test('shapes: a mouse drag into the top-left hole still lands (it sits under the parent hold zone)', async ({ page }) => {
    await page.setViewportSize({ width: 400, height: 860 });
    await startPlay(page);
    await page.evaluate(() => { childAge = 'toddler'; setMode('shapes'); });
    const g = await page.evaluate(() => { const L = shapeLayout(), k = sb.holes[0], p = sb.pieces.find(p => p.k === k);
      return { at: L.pos(p), home: L.hole(k) }; });
    expect(g.home.x).toBeLessThan(130); expect(g.home.y).toBeLessThan(130); // inside #holdzone
    await page.mouse.move(g.at.x, g.at.y); await page.mouse.down();
    await page.mouse.move(g.home.x, g.home.y, { steps: 2 }); await page.mouse.up();
    expect(await page.evaluate(() => sb.pieces.find(p => p.k === sb.holes[0]).placed)).toBe(true);
    await expect(page.locator('#panel')).toBeHidden();
  });

  test('xylophone: keys 1-8 and A-K play the matching bar, low to high', async ({ page }) => {
    await startPlay(page);
    await page.evaluate(() => {
      setMode('xylophone'); window.__freqs = [];
      note = (f) => window.__freqs.push(f);
    });
    for (const k of ['1', '8', 'a', 'k']) await page.keyboard.press(k);
    const f = await page.evaluate(() => window.__freqs);
    expect(f).toEqual([261.63, 523.25, 261.63, 523.25]);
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

  test('typing "parent" opens the parent menu', async ({ page }) => {
    await startPlay(page);
    await expect(page.locator('#panel')).toBeHidden();
    await page.keyboard.type('parent');
    await expect(page.locator('#panel')).toBeVisible();
    await expect(page.locator('#lockTip')).toContainText('Guided Access');
  });

  test('calm motion makes fewer particles and persists', async ({ page }) => {
    await startPlay(page);
    const full = await page.evaluate(() => { particles = []; burst(100, 100, null, 18); return particles.length; });
    await openParentMenu(page);
    await page.locator('#btnMotion').click();
    await expect(page.locator('#btnMotion')).toHaveText(/Motion: calm/);
    const calmN = await page.evaluate(() => { particles = []; burst(100, 100, null, 18); return particles.length; });
    expect(calmN).toBeLessThan(full);
    await page.reload();
    await expect(page.locator('#btnMotion')).toHaveText(/Motion: calm/);
  });

  test('device reduce-motion setting defaults to calm', async ({ browser }) => {
    const ctx = await browser.newContext({ reducedMotion: 'reduce' });
    const page = await ctx.newPage();
    await page.goto('/play.html');
    expect(await page.evaluate(() => calm)).toBe(true);
    await ctx.close();
  });

  test('a held-down key plays and counts once until released', async ({ page }) => {
    await startPlay(page);
    const n = await page.evaluate(() => {
      const before = sessionSmashes;
      dispatchEvent(new KeyboardEvent('keydown', { key: 'a', bubbles: true }));
      for (let i = 0; i < 20; i++) dispatchEvent(new KeyboardEvent('keydown', { key: 'a', repeat: true, bubbles: true }));
      return sessionSmashes - before;
    });
    expect(n).toBe(1);
  });

  test('sound effects play through a gentle master volume', async ({ page }) => {
    await startPlay(page);
    await page.keyboard.press('a');
    const vol = await page.evaluate(() => OUT && OUT.gain.value);
    expect(vol).toBeCloseTo(0.5);
  });

  test('theme worlds: Space, Ocean and Candy give bursts their own look and motion', async ({ page }) => {
    await page.goto('/play.html');
    const look = (k) => page.evaluate((k) => {
      applyTheme(k); particles = []; burst(200, 200, null, 18);
      return { shapes: [...new Set(particles.map(p => p.shape))], g: particles[0].g };
    }, k);
    expect(await look('space')).toEqual({ shapes: ['star'], g: 0.015 });
    expect(await look('ocean')).toEqual({ shapes: ['bubble'], g: -0.05 });   // floats up
    expect(await look('candy')).toEqual({ shapes: ['confetti'], g: 0.07 });
    const plain = await look('midnight');                                    // other themes unchanged
    expect(plain.g).toBe(0.18);
    expect(plain.shapes.every(s => ['circle', 'star', 'square', 'heart'].includes(s))).toBe(true);
  });

  test('auto theme follows day and night', async ({ page }) => {
    await page.goto('/play.html');
    const bgAt = (h) => page.evaluate((h) => {
      Date.prototype.getHours = () => h; applyTheme('auto'); return THEME.bg;
    }, h);
    expect(await bgAt(12)).toBe('#f3ecff');   // daytime -> Daydream
    expect(await bgAt(22)).toBe(null);        // night -> Midnight (mode backgrounds)
    expect(await page.evaluate(() => localStorage.getItem('tt_theme'))).toBe('auto');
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
    for (const p of ['/play.html', '/play', '/', '/games', '/tips', '/about.html']) {
      await page.goto(p);
      await expect(page.locator('body'), p).toContainText('TinyTaps');
    }
    await page.goto('/play.html');
    await expect(page.locator('#start')).toBeVisible();
    await context.setOffline(false);
  });
});
