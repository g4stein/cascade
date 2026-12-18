import {defineConfig} from 'vite'

export function browserBoundary() {
  const serverOnly = /(?:^|\/)(?:server|out)\/|(?:^|\/)(?:openai|@fireworks-ai)(?:\/|$)|(?:^|:)node:(?:perf_hooks|fs|crypto)(?:\/|$)/u
  return {
    name: 'cascade-no-inference-in-browser',
    enforce: 'pre',
    moduleParsed({id, importedIds, dynamicallyImportedIds}) {
      if ([id, ...importedIds, ...dynamicallyImportedIds].some(path => serverOnly.test(path.replaceAll('\\', '/'))))
        this.error('Server-only inference or Node dependency in the browser graph')
    },
    generateBundle(_options, bundle) {
      const key = process.env.FIREWORKS_API_KEY?.trim()
      for (const entry of Object.values(bundle)) {
        const text = entry.type === 'chunk' ? entry.code : typeof entry.source === 'string' ? entry.source :
          new TextDecoder().decode(entry.source)
        if (/FIREWORKS_API_KEY|api\.fireworks\.ai\/inference\/v1/u.test(text) || (key && text.includes(key)))
          this.error('Inference endpoint or credential material in browser output')
      }
    }
  }
}

export default defineConfig({envPrefix: [], plugins: [browserBoundary()], worker: {plugins: () => [browserBoundary()]}})
