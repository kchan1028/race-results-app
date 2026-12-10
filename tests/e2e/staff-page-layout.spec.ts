// @covers src/app/globals.css
import { expect, test, type Page } from '@playwright/test';
import { signInWithStaffTabs } from './staff-session-fixture';

// The browser's accent (caret, checkboxes) is the club blue; actions are ink.
const accent = 'rgb(31, 79, 216)';
const ink = 'rgb(11, 11, 12)';

// A registration export with several row problems, so the preview renders a list and a table.
const previewCsv = [
  'First Name,Last Name,Email,Phone,Team,Category Entered,Bib,License Number,Date of Birth,Emergency Contact',
  'Ana,Rider,ana@example.test,555-0101,"Fixture Team, East",Women 1/2/3,101,F100001,1990-04-02,Pat 555-0199',
  'Ben,Rider,ben@example.test,555-0102,,Men 4/5,102,,1985-11-30,',
  'Cy,Rider,cy@example.test,555-0103,Fixture Team,,102,F100001,1991-06-07,Sam',
].join('\n') + '\n';

async function measureCh(page: Page, selector: string, count: number) {
  return page.locator(selector).evaluate((element, characters) => {
    const style = getComputedStyle(element);
    const probe = document.createElement('div');
    probe.style.fontFamily = style.fontFamily;
    probe.style.fontSize = style.fontSize;
    probe.style.fontWeight = style.fontWeight;
    probe.style.fontStyle = style.fontStyle;
    probe.style.width = `${characters}ch`;
    probe.style.position = 'absolute';
    probe.style.visibility = 'hidden';
    document.body.append(probe);
    const width = probe.getBoundingClientRect().width;
    probe.remove();
    return { maxWidth: parseFloat(style.maxWidth), characters: width };
  }, count);
}

test('a phone keeps the staff title small and the first field on screen @smoke', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 720 });
  await page.goto('/sign-in');

  const title = page.getByRole('heading', { level: 1, name: 'Staff sign-in' });
  await expect(title).toBeVisible();
  await expect(title).toHaveCSS('font-size', '28px');
  await expect(title).toHaveCSS('line-height', '30.8px');
  await expect(title).toHaveCSS('letter-spacing', '-0.7px');
  await expect(title).toHaveCSS('margin-top', '0px');
  await expect(title).toHaveCSS('margin-bottom', '8px');
  await expect(title).toHaveCSS('text-wrap', 'balance');

  const main = page.getByRole('main');
  await expect(main).toHaveCSS('padding-top', '24px');
  await expect(main).toHaveCSS('padding-bottom', '32px');
  await expect(main).toHaveCSS('padding-left', '24px');
  await expect(main).toHaveCSS('padding-right', '24px');

  const intro = page.locator('main > p');
  await expect(intro).toHaveCSS('line-height', '25.6px');
  const measure = await measureCh(page, 'main > p', 65);
  expect(measure.maxWidth).toBeCloseTo(measure.characters, 0);

  const email = page.getByLabel('Email');
  await expect(email).toBeVisible();
  await expect(email).toHaveCSS('font-size', '16px');
  await expect(email).toHaveCSS('min-height', '44px');
  await expect(email).toHaveCSS('padding-top', '8px');
  await expect(email).toHaveCSS('padding-right', '16px');
  await expect(email).toHaveCSS('padding-bottom', '8px');
  await expect(email).toHaveCSS('padding-left', '16px');
  await expect(email).toHaveCSS('border-top-width', '1px');
  await expect(email).toHaveCSS('border-top-style', 'solid');
  await expect(email).toHaveCSS('border-top-color', 'rgb(107, 112, 121)');
  await expect(email).toHaveCSS('border-top-left-radius', '6px');
  await expect(email).toHaveCSS('background-color', 'rgb(255, 255, 255)');
  await expect(page.locator('label[for="email"]')).toHaveCSS('margin-bottom', '-8px');
  await expect(page.locator('label[for="email"]')).toHaveCSS('font-weight', '600');

  const fieldBottom = await email.evaluate((field) => field.getBoundingClientRect().bottom);
  expect(fieldBottom).toBeLessThanOrEqual(720);

  const root = page.locator('html');
  await expect(root).toHaveCSS('accent-color', accent);
  await expect(root).toHaveCSS('caret-color', accent);
  const selection = await title.evaluate((heading) => {
    const style = getComputedStyle(heading, '::selection');
    return { background: style.backgroundColor, color: style.color };
  });
  expect(selection).toEqual({ background: 'rgb(207, 220, 251)', color: ink });
});

test('the title and page padding grow with the window, then stop', async ({ page }) => {
  await page.setViewportSize({ width: 600, height: 800 });
  await page.goto('/sign-in');
  const title = page.getByRole('heading', { level: 1, name: 'Staff sign-in' });
  const main = page.getByRole('main');
  await expect(title).toHaveCSS('font-size', '30px');
  await expect(title).toHaveCSS('line-height', '33px');
  await expect(title).toHaveCSS('letter-spacing', '-0.75px');
  await expect(main).toHaveCSS('padding-top', '30px');
  await expect(main).toHaveCSS('padding-bottom', '32px');

  await page.setViewportSize({ width: 1280, height: 800 });
  await expect(title).toHaveCSS('font-size', '40px');
  await expect(title).toHaveCSS('line-height', '44px');
  await expect(title).toHaveCSS('letter-spacing', '-1px');
  await expect(main).toHaveCSS('padding-top', '56px');
  await expect(main).toHaveCSS('padding-bottom', '32px');
  await expect(main).toHaveCSS('padding-left', '24px');
});

test('lists, tables and fields share the staff measure @smoke', async ({ page }) => {
  await signInWithStaffTabs(page);
  await page.goto('/admin/import');
  const file = page.getByLabel('Registration CSV');
  await expect(file).toBeEnabled();
  await expect(file).toHaveCSS('padding-top', '4px');
  await expect(file).toHaveCSS('padding-bottom', '4px');
  await expect(file).toHaveCSS('min-height', 'auto');
  const fileHeight = await file.evaluate((input) => input.getBoundingClientRect().height);
  expect(fileHeight).toBeCloseTo(44, 0);

  const chooser = await file.evaluate((input) => {
    const style = getComputedStyle(input, '::file-selector-button');
    return {
      minHeight: style.minHeight,
      marginRight: style.marginRight,
      paddingTop: style.paddingTop,
      paddingLeft: style.paddingLeft,
      color: style.color,
      fontWeight: style.fontWeight,
      borderTopWidth: style.borderTopWidth,
      borderTopStyle: style.borderTopStyle,
      borderTopColor: style.borderTopColor,
      borderRadius: style.borderTopLeftRadius,
      background: style.backgroundColor,
      cursor: style.cursor,
    };
  });
  expect(chooser).toEqual({
    minHeight: '34px',
    marginRight: '16px',
    paddingTop: '4px',
    paddingLeft: '16px',
    color: ink,
    fontWeight: '600',
    borderTopWidth: '1px',
    borderTopStyle: 'solid',
    borderTopColor: ink,
    borderRadius: '4px',
    background: 'rgba(0, 0, 0, 0)',
    cursor: 'pointer',
  });

  await file.hover({ position: { x: 24, y: 22 } });
  const hovered = await file.evaluate((input) => getComputedStyle(input, '::file-selector-button').backgroundColor);
  expect(hovered).toBe('rgb(238, 240, 242)');

  await file.setInputFiles({ name: 'fixture-export.csv', mimeType: 'text/csv', buffer: Buffer.from(previewCsv) });
  const heading = page.getByRole('heading', { level: 2, name: 'fixture-export.csv' });
  await expect(heading).toBeVisible();
  await expect(heading).toHaveCSS('font-size', '20px');
  await expect(heading).toHaveCSS('line-height', '25px');
  await expect(heading).toHaveCSS('margin-top', '0px');
  await expect(heading).toHaveCSS('margin-bottom', '8px');
  await expect(heading).toHaveCSS('text-wrap', 'balance');
  await expect(heading).toHaveCSS('overflow-wrap', 'anywhere');

  const section = page.getByRole('region', { name: 'fixture-export.csv' });
  await expect(section).toHaveCSS('margin-top', '32px');

  const problems = page.getByRole('main').getByRole('list');
  await expect(problems).toHaveCSS('margin-top', '0px');
  await expect(problems).toHaveCSS('padding-left', '24px');
  await expect(problems).toHaveCSS('line-height', '24px');
  await expect(problems).toHaveCSS('font-variant-numeric', 'tabular-nums');
  await expect(problems.getByRole('listitem').nth(0)).toHaveCSS('margin-top', '0px');
  await expect(problems.getByRole('listitem').nth(1)).toHaveCSS('margin-top', '4px');

  const table = page.getByRole('table');
  await expect(table).toHaveCSS('font-size', '14px');
  await expect(table).toHaveCSS('font-variant-numeric', 'tabular-nums');

  const probed = await page.locator('main').evaluate((main) => {
    const host = document.createElement('div');
    host.innerHTML = [
      '<div id="probe-sections"><section id="probe-section-a"><h2>First group</h2></section>',
      '<section id="probe-section-b"><h2>Next group</h2></section></div>',
      '<p id="probe-lead">Lead</p>',
      '<h3 id="probe-h3">Detail</h3>',
      '<select id="probe-select"><option>One</option></select>',
      '<textarea id="probe-textarea"></textarea>',
      '<input id="probe-check" type="checkbox">',
      '<input id="probe-radio" type="radio">',
      '<ol id="probe-ol"><li>1</li><li>2</li></ol>',
    ].join('');
    main.append(host);
    const style = (id: string) => getComputedStyle(document.getElementById(id)!);
    const h3 = style('probe-h3');
    const select = style('probe-select');
    const textarea = style('probe-textarea');
    const secondItem = document.querySelector('#probe-ol li + li')!;
    return {
      firstSectionMargin: style('probe-section-a').marginTop,
      nextSectionMargin: style('probe-section-b').marginTop,
      h3MarginTop: h3.marginTop,
      h3MarginBottom: h3.marginBottom,
      h3FontSize: h3.fontSize,
      h3LineHeight: h3.lineHeight,
      selectFontSize: select.fontSize,
      selectMinHeight: select.minHeight,
      selectPadding: `${select.paddingTop} ${select.paddingRight}`,
      selectRadius: select.borderTopLeftRadius,
      selectBorder: `${select.borderTopWidth} ${select.borderTopStyle} ${select.borderTopColor}`,
      textareaFontSize: textarea.fontSize,
      textareaMinHeight: textarea.minHeight,
      textareaLineHeight: textarea.lineHeight,
      textareaResize: textarea.resize,
      checkAccent: style('probe-check').accentColor,
      radioAccent: style('probe-radio').accentColor,
      listNumbers: style('probe-ol').fontVariantNumeric,
      secondItemMargin: getComputedStyle(secondItem).marginTop,
    };
  });

  expect(probed).toEqual({
    firstSectionMargin: '0px',
    nextSectionMargin: '32px',
    h3MarginTop: '24px',
    h3MarginBottom: '8px',
    h3FontSize: '16px',
    h3LineHeight: '20px',
    selectFontSize: '16px',
    selectMinHeight: '44px',
    selectPadding: '8px 16px',
    selectRadius: '6px',
    selectBorder: '1px solid rgb(107, 112, 121)',
    textareaFontSize: '16px',
    textareaMinHeight: '96px',
    textareaLineHeight: '24px',
    textareaResize: 'vertical',
    checkAccent: accent,
    radioAccent: accent,
    listNumbers: 'tabular-nums',
    secondItemMargin: '4px',
  });
});
