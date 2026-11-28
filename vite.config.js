import { createReadStream } from 'node:fs'
import { stat } from 'node:fs/promises'
import { pipeline } from 'node:stream/promises'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import { defineConfig } from 'vite'

const apkPath = '/downloads/ourcity-cleanup-driver.apk'

function driverDownload(mode) {
  const variant = mode === 'cloud' ? 'cloud' : 'local'
  const file = new URL(`./android-driver/app/build/outputs/apk/debug/ourcity-cleanup-driver-${variant}.apk`, import.meta.url)
  return {
    name: 'ourcity-driver-download',
    configureServer(server) {
      server.middlewares.use(async (req, res, next) => {
        if (req.url?.split('?')[0] !== apkPath || !['GET', 'HEAD'].includes(req.method)) return next()
        const apk = await stat(file).catch(() => null)
        if (!apk?.isFile()) return next()

        res.setHeader('Content-Type', 'application/vnd.android.package-archive')
        res.setHeader('Content-Length', apk.size)
        res.setHeader('Content-Disposition', 'attachment; filename="ourcity-cleanup-driver.apk"')
        res.setHeader('Cache-Control', 'no-store')
        if (req.method === 'HEAD') return res.end()
        await pipeline(createReadStream(file), res).catch((error) => {
          if (error.code !== 'ERR_STREAM_PREMATURE_CLOSE') server.config.logger.error(error.message)
        })
      })
    },
  }
}

export default defineConfig(({ command, mode }) => {
  if (command === 'build' && process.env.VERCEL === '1') {
    const { VITE_SUPABASE_URL: url, VITE_SUPABASE_ANON_KEY: key, VITE_DEMO: demo } = process.env
    if (demo === 'true') throw new Error('Disable VITE_DEMO for Vercel builds.')
    if (URL.parse(url ?? '')?.protocol !== 'https:') {
      throw new Error('Set VITE_SUPABASE_URL to the HTTPS Supabase Cloud project URL in Vercel.')
    }
    let legacyRole
    try {
      legacyRole = JSON.parse(Buffer.from(key?.split('.')[1] ?? '', 'base64url').toString()).role
    } catch {
      // Publishable keys are not JWTs.
    }
    if (!key?.startsWith('sb_publishable_') && legacyRole !== 'anon') {
      throw new Error('Set VITE_SUPABASE_ANON_KEY to the Supabase publishable or legacy anon key in Vercel.')
    }
  }

  return {
    plugins: [react(), tailwindcss(), command === 'serve' && driverDownload(mode)],
  }
})
