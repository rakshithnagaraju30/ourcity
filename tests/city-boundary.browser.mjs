// Run against Vite in demo mode. Playwright can be supplied by the test runner.
import assert from 'node:assert/strict'
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright')
const browser = await chromium.launch({ headless: true })
try {
  const base = process.env.DEMO_URL || 'http://127.0.0.1:5188'
  const desktop = await browser.newPage({ viewport: { width: 1280, height: 800 } })
  await desktop.goto(base + '/?city=delhi')
  await desktop.getByRole('button', { name: 'Report from your phone' }).click()
  const dialog = desktop.getByRole('dialog', { name: 'Report from your phone' })
  await dialog.getByRole('img', { name: /QR code/ }).waitFor()
  const reportLink = await dialog.getByRole('link', { name: 'Open report form' }).getAttribute('href')
  assert.equal(reportLink, base + '/?city=delhi&report=1')

  const context = await browser.newContext({
    viewport: { width: 390, height: 844 },
    isMobile: true,
    hasTouch: true,
    geolocation: { latitude: 19.076, longitude: 72.8777, accuracy: 10 },
    permissions: ['geolocation'],
  })
  const page = await context.newPage()
  await page.route('**/*', (route) => {
    if (/^https?:/.test(route.request().url()) && !route.request().url().startsWith(base + '/')) return route.abort()
    return route.continue()
  })
  await page.goto(reportLink)
  await page.getByRole('dialog', { name: 'Report a garbage spot' }).waitFor()
  await page.goto(base + '/?city=delhi')
  await page.evaluate(async () => {
    const { supabase } = await import('/src/lib/supabase.js')
    const { demoSupabase } = await import('/src/lib/demoSupabase.js')
    if (supabase !== demoSupabase) throw new Error('Browser test requires demo mode')
    const original = supabase.storage.from.bind(supabase.storage)
    window.uploads = 0
    supabase.storage.from = (bucket) => {
      const storage = original(bucket)
      const upload = storage.upload.bind(storage)
      storage.upload = (...args) => { window.uploads++; return upload(...args) }
      return storage
    }
  })
  const chooser = page.waitForEvent('filechooser')
  await page.getByRole('button', { name: 'Scan to report', exact: true }).click()
  const camera = await chooser
  assert.equal(await camera.element().getAttribute('capture'), 'environment')
  await camera.setFiles({
    name: 'test.png', mimeType: 'image/png',
    buffer: Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jh1sAAAAASUVORK5CYII=', 'base64'),
  })
  const message = 'This location is outside the boundary of Delhi. Please select a location within the city or change your selected city.'
  await page.getByText(message, { exact: true }).waitFor()
  const next = page.getByRole('button', { name: 'Continue', exact: true })
  assert(await next.isDisabled())
  assert.equal(await page.evaluate(() => window.uploads), 0)
  const preview = page.getByAltText('Your photo')
  const photo = await preview.getAttribute('src')
  await page.getByLabel('Selected city').selectOption('mumbai')
  await next.click()
  assert.equal(await page.getByRole('heading', { name: 'What kind of waste?' }).count(), 1)
  await page.getByRole('button', { name: 'Back', exact: true }).click()
  assert.equal(await preview.getAttribute('src'), photo)
  assert.equal(await page.evaluate(() => window.uploads), 0)
  await next.click()
  await page.getByRole('button', { name: 'Garbage pile' }).click()
  await page.getByRole('button', { name: /Moderate/ }).click()
  await page.getByRole('button', { name: 'Submit report', exact: true }).click()
  await page.getByText('Report submitted', { exact: true }).waitFor()
  assert((await page.evaluate(() => window.uploads)) > 0)
  console.log('Passed: out-of-city GPS blocked, selected city revalidated, photo retained, no premature upload.')
} finally {
  await browser.close()
}
