import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import { defineConfig } from 'vite'

export default defineConfig(({ command }) => {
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

  return { plugins: [react(), tailwindcss()] }
})
