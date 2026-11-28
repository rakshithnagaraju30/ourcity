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
  await desktop.goto(reportLink)
  await desktop.getByRole('button', { name: 'Report from your phone' }).waitFor()
  assert.equal(await desktop.getByRole('dialog', { name: 'Report a garbage spot' }).count(), 0)

  const context = await browser.newContext({
    viewport: { width: 390, height: 844 },
    isMobile: true,
    hasTouch: true,
    geolocation: { latitude: 19.076, longitude: 72.8777, accuracy: 10 },
    permissions: ['geolocation', 'camera'],
  })
  const page = await context.newPage()
  await page.addInitScript(() => {
    navigator.mediaDevices.getUserMedia = async () => {
      const canvas = document.createElement('canvas')
      canvas.width = 320
      canvas.height = 480
      const context = canvas.getContext('2d')
      const stream = canvas.captureStream(15)
      const track = stream.getVideoTracks()[0]
      const timer = setInterval(() => {
        if (track.readyState === 'ended') return clearInterval(timer)
        context.fillStyle = '#416386'
        context.fillRect(0, 0, 320, 480)
      }, 70)
      return stream
    }
    let nextWatch = 0
    const watches = new Map()
    function reading(accuracy) {
      return { coords: { latitude: 19.076, longitude: 72.8777, accuracy } }
    }
    navigator.geolocation.watchPosition = (callback) => {
      const id = ++nextWatch
      watches.set(id, callback)
      setTimeout(() => watches.get(id)?.(reading(150)), 0)
      return id
    }
    navigator.geolocation.clearWatch = (id) => watches.delete(id)
    window.finishGPS = () => watches.forEach((callback) => callback(reading(8)))
  })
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
      storage.upload = (...args) => {
        window.uploads++
        if (window.uploads === 1) return { error: { message: 'Test upload failure' } }
        return upload(...args)
      }
      return storage
    }
  })
  await page.getByRole('button', { name: 'Scan to report', exact: true }).click()
  await page.getByText('Improving accuracy · ±150 m', { exact: true }).waitFor()
  const shutter = page.getByRole('button', { name: 'Take photo', exact: true })
  assert(await shutter.isDisabled())
  await page.evaluate(() => window.finishGPS())
  await page.getByText(/This location is outside the boundary of Delhi/).waitFor()
  assert(await shutter.isDisabled())
  await page.getByLabel('Selected city').selectOption('mumbai')
  await page.getByText('Location locked · ±8 m', { exact: true }).waitFor()
  await shutter.click()
  await page.getByAltText('Your photo').waitFor()
  await page.getByRole('button', { name: 'Retake', exact: true }).click()
  await shutter.click()
  const next = page.getByRole('button', { name: 'Use photo', exact: true })
  assert.equal(await page.evaluate(() => window.uploads), 0)
  const preview = page.getByAltText('Your photo')
  const photo = await preview.getAttribute('src')
  await next.click()
  await page.getByRole('heading', { name: 'Step 1 of 3' }).waitFor()
  await page.getByRole('button', { name: 'Back', exact: true }).click()
  assert.equal(await preview.getAttribute('src'), photo)
  assert.equal(await page.evaluate(() => window.uploads), 0)
  await next.click()
  const advance = page.getByRole('button', { name: 'Next', exact: true })
  assert(await advance.isDisabled())
  await page.getByRole('button', { name: 'Garbage pile' }).click()
  await page.getByRole('heading', { name: 'Step 1 of 3' }).waitFor()
  await advance.click()
  await page.getByRole('heading', { name: 'Step 2 of 3' }).waitFor()
  assert(await advance.isDisabled())
  await page.getByRole('button', { name: /Moderate/ }).click()
  await advance.click()
  await page.getByRole('heading', { name: 'Step 3 of 3' }).waitFor()
  await page.getByRole('button', { name: 'Skip and submit', exact: true }).waitFor()
  await page.getByLabel('Landmark').fill('Near the test bus stop')
  await page.getByRole('button', { name: 'Submit report', exact: true }).click()
  await page.getByRole('alert').getByText(/Photo upload failed/).waitFor()
  assert.equal(await page.getByText('Report submitted', { exact: true }).count(), 0)
  await page.getByRole('button', { name: 'Retry submission' }).click()
  await page.getByText('Report submitted', { exact: true }).waitFor()
  assert((await page.evaluate(() => window.uploads)) > 0)
  console.log('Passed: live camera, improving GPS, retake, boundary validation, failed upload and successful retry.')
} finally {
  await browser.close()
}
