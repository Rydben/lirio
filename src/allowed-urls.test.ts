// Lirio solo abre enlaces de una lista (capabilities/default.json). Todo enlace que la interfaz o los datos quieran
// abrir tiene que estar en ella; si no, el botón no hace nada en la app de verdad (en las pruebas sí funciona).
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

const ROOT = join(__dirname)
const caps = JSON.parse(readFileSync(join(__dirname, '..', 'src-tauri', 'capabilities', 'default.json'), 'utf-8'))
const allowed: string[] = caps.permissions
  .filter((p: any) => typeof p === 'object' && p.identifier === 'opener:allow-open-url')
  .flatMap((p: any) => p.allow.map((a: any) => a.url as string))

function files(dir: string): string[] {
  return readdirSync(dir).flatMap((f) => {
    const p = join(dir, f)
    if (statSync(p).isDirectory()) return files(p)
    return /\.(tsx?|json)$/.test(f) && !/\.test\.tsx?$/.test(f) ? [p] : []
  })
}

const covered = (url: string) => allowed.some((pat) => url.startsWith(pat.replace(/\*$/, '')))

describe('enlaces que se pueden abrir', () => {
  it('cada enlace https de la interfaz y de los datos está permitido', () => {
    const urls = new Set<string>()
    for (const f of files(ROOT)) for (const m of readFileSync(f, 'utf-8').matchAll(/https:\/\/[a-z0-9.-]+\/[^\s'"`)]*/g)) urls.add(m[0])
    // enlaces que no se abren con el navegador (descargas y consultas internas del núcleo)
    const internal = (u: string) => /localhost|127\.0\.0\.1/.test(u)
    const missing = [...urls].filter((u) => !internal(u) && !covered(u))
    expect(missing).toEqual([])
  })
})
