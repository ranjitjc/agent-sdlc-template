import AxeBuilder from '@axe-core/playwright';
import { expect, type Page, type TestInfo } from '@playwright/test';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

// Shared checks for the QA agent's Playwright specs. Specs live in tests/qa/<feature>/
// and import from here, so each check is written once and works the same everywhere.

export const repoRoot = join(__dirname, '..', '..', '..');

/** Viewports the team designs for. Use the ones the feature's UX docs name. */
export const VIEWPORTS = {
  narrow: { width: 320, height: 640 }, // WCAG 1.4.10 reflow width
  phone: { width: 375, height: 812 },
  tabletLandscape: { width: 1180, height: 820 },
  desktop: { width: 1280, height: 800 },
} as const;

/** file:// URL of an HTML design, for example designUrl('sign-up', 'form'). */
export function designUrl(feature: string, screen: string): string {
  return pathToFileURL(join(repoRoot, 'docs', 'ui', feature, `${screen}.html`)).href;
}

/**
 * Blocks and records every request that leaves the machine. Call before page.goto.
 * Designs must be self-contained, so the returned list should stay empty.
 */
export async function trackExternalRequests(
  page: Page,
  /** Origins that are allowed too, for example the running apps: ['http://localhost:5173']. */
  allowedOrigins: string[] = [],
): Promise<string[]> {
  const external: string[] = [];
  await page.route('**/*', (route) => {
    const url = route.request().url();
    if (/^(file|data|blob|about):/.test(url)) return route.continue();
    if (process.env.QA_BASE_URL && url.startsWith(process.env.QA_BASE_URL)) return route.continue();
    if (allowedOrigins.some((o) => url.startsWith(o))) return route.continue();
    external.push(url);
    return route.abort();
  });
  return external;
}

/** WCAG 2.2 A and AA rules from axe-core. The full axe output is attached to the run. */
export async function expectNoAxeViolations(
  page: Page,
  testInfo: TestInfo,
  options: { include?: string; exclude?: string; disableRules?: string[] } = {},
) {
  let builder = new AxeBuilder({ page }).withTags([
    'wcag2a',
    'wcag2aa',
    'wcag21a',
    'wcag21aa',
    'wcag22aa',
  ]);
  if (options.include) builder = builder.include(options.include);
  if (options.exclude) builder = builder.exclude(options.exclude);
  if (options.disableRules?.length) builder = builder.disableRules(options.disableRules);
  const results = await builder.analyze();
  await testInfo.attach('axe-results.json', {
    body: JSON.stringify(results.violations, null, 2),
    contentType: 'application/json',
  });
  const summary = results.violations.map(
    (v) =>
      `${v.id} (${v.impact}): ${v.help} [${v.tags.filter((t) => t.startsWith('wcag')).join(', ')}] at ${v.nodes
        .slice(0, 5)
        .map((n) => n.target.join(' '))
        .join('; ')}`,
  );
  expect.soft(summary, 'axe-core WCAG 2.2 AA violations').toEqual([]);
}

/** WCAG 1.4.10: no sideways scrolling. Set the 320 px viewport first. */
export async function expectNoHorizontalScroll(page: Page) {
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect.soft(overflow, 'page is wider than the viewport (WCAG 1.4.10)').toBeLessThanOrEqual(0);
}

const INTERACTIVE =
  'a[href], button, input:not([type=hidden]), select, textarea, summary, [role=button], [role=link], [role=checkbox], [role=radio], [role=switch], [role=tab], [tabindex]:not([tabindex="-1"])';

/** Visible interactive elements smaller than min x min CSS px (inline text links are excluded). */
export async function findSmallTargets(page: Page, min: number): Promise<string[]> {
  return page.evaluate(
    ({ selector, min }) => {
      const describe = (el: Element) => {
        const id = el.id ? `#${el.id}` : '';
        const cls = el.classList.length ? `.${[...el.classList].join('.')}` : '';
        const text = (el.textContent ?? '').trim().slice(0, 40);
        return `${el.tagName.toLowerCase()}${id}${cls} "${text}"`;
      };
      return [...document.querySelectorAll(selector)]
        .filter((el) => {
          const style = getComputedStyle(el);
          if (style.display === 'inline' && el.tagName === 'A') return false;
          const r = el.getBoundingClientRect();
          if (r.width === 0 || r.height === 0 || style.visibility === 'hidden') return false;
          if (r.width >= min && r.height >= min) return false;
          // A visually hidden (sr-only, 1x1 px) radio or checkbox is operated through its visible
          // label: skip it when that label meets the same size threshold. Ordinary controls are not skipped.
          if (el instanceof HTMLInputElement && (el.type === 'radio' || el.type === 'checkbox') && r.width <= 2 && r.height <= 2) {
            const labels = [...(el.labels ?? [])];
            const wrapping = el.closest('label');
            if (wrapping && !labels.includes(wrapping)) labels.push(wrapping);
            const big = labels.some((l) => {
              const lr = l.getBoundingClientRect();
              return getComputedStyle(l).visibility !== 'hidden' && lr.width >= min && lr.height >= min;
            });
            if (big) return false;
          }
          return true;
        })
        .map((el) => {
          const r = el.getBoundingClientRect();
          return `${describe(el)} is ${Math.round(r.width)}x${Math.round(r.height)}`;
        });
    },
    { selector: INTERACTIVE, min },
  );
}

/** WCAG 2.5.8 minimum (24 px), plus the design system's 44 px rule as a separate check. */
export async function expectTargetSizes(page: Page, designSystemMin = 44) {
  expect.soft(await findSmallTargets(page, 24), 'targets under 24x24 px (WCAG 2.5.8)').toEqual([]);
  expect
    .soft(await findSmallTargets(page, designSystemMin), `targets under ${designSystemMin}x${designSystemMin} px (design system)`)
    .toEqual([]);
}

/** WCAG 2.1.1 and 2.4.7: Tab through the page and check every focused element shows focus. */
export async function expectVisibleFocus(page: Page, maxTabs = 60) {
  const problems: string[] = [];
  const seen = new Set<string>();
  for (let i = 0; i < maxTabs; i++) {
    await page.keyboard.press('Tab');
    const info = await page.evaluate(() => {
      const el = document.activeElement as HTMLElement | null;
      if (!el || el === document.body) return null;
      const s = getComputedStyle(el);
      const outline = s.outlineStyle !== 'none' && parseFloat(s.outlineWidth) > 0;
      const shadow = s.boxShadow !== 'none';
      const path = (() => {
        const parts: string[] = [];
        let node: Element | null = el;
        while (node && parts.length < 4) {
          const index = node.parentElement ? [...node.parentElement.children].indexOf(node) + 1 : 1;
          parts.unshift(`${node.tagName.toLowerCase()}${node.id ? `#${node.id}` : `:nth-child(${index})`}`);
          node = node.parentElement;
        }
        return parts.join(' > ');
      })();
      return { path, label: (el.getAttribute('aria-label') ?? el.textContent ?? '').trim().slice(0, 40), visible: outline || shadow };
    });
    if (!info) continue;
    if (seen.has(info.path)) break; // focus has wrapped around
    seen.add(info.path);
    if (!info.visible) problems.push(`${info.path} "${info.label}" has no visible focus style`);
  }
  expect.soft(seen.size, 'nothing on the page can be reached with Tab').toBeGreaterThan(0);
  expect.soft(problems, 'focus not visible (WCAG 2.4.7)').toEqual([]);
}

/** Every state frame the UX state inventory lists is on the page, by its label. */
export async function expectStateFrames(page: Page, labels: string[]) {
  for (const label of labels) {
    await expect.soft(page.getByText(label, { exact: true }).first(), `state frame "${label}"`).toBeVisible();
  }
}

/** Copy from the UX copy deck appears word for word. */
export async function expectCopy(page: Page, strings: string[]) {
  for (const text of strings) {
    await expect.soft(page.getByText(text, { exact: true }).first(), `copy "${text}"`).toBeVisible();
  }
}

/** Keyboard focus is on the element with this role and accessible name (for a running app). */
export async function expectFocusOn(page: Page, role: Parameters<Page['getByRole']>[0], name: string | RegExp) {
  await expect(page.getByRole(role, { name }).first(), `focus should be on the ${role} "${String(name)}"`).toBeFocused();
}
