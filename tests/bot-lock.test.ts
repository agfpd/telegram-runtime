import { describe, expect, test } from 'bun:test'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { acquireProcessLock } from '../src/botLock.ts'

function tempLock(): { dir: string; path: string } {
  const dir = mkdtempSync(join(tmpdir(), 'telegram-bot-lock-'))
  return { dir, path: join(dir, 'runtime.lock') }
}

async function waitFor(path: string, timeoutMs = 3_000): Promise<void> {
  const deadline = Date.now() + timeoutMs
  while (!existsSync(path) && Date.now() < deadline) await Bun.sleep(20)
  if (!existsSync(path)) throw new Error(`timed out waiting for ${path}`)
}

describe('identity-aware bot runtime lock', () => {
  test('legacy PID-only lock owned by a live foreign process is reclaimed (PID reuse regression)', async () => {
    const { dir, path } = tempLock()
    const foreign = Bun.spawn(['/bin/sleep', '30'])
    try {
      writeFileSync(path, `${foreign.pid}\n`, { mode: 0o600 })

      const release = acquireProcessLock(path, 'bot "pid_reuse_bot"')
      const owner = JSON.parse(readFileSync(path, 'utf8'))
      expect(owner).toMatchObject({ version: 1, pid: process.pid })
      expect(owner.processStarted).toBeString()
      expect(owner.executable).toBeString()
      expect(owner.instance).toBeString()
      expect(() => process.kill(foreign.pid, 0)).not.toThrow()

      release()
      expect(existsSync(path)).toBe(false)
    } finally {
      foreign.kill()
      await foreign.exited
      rmSync(dir, { recursive: true, force: true })
    }
  })

  test('v1 lock whose PID now identifies a different process instance is reclaimed', async () => {
    const { dir, path } = tempLock()
    const foreign = Bun.spawn(['/bin/sleep', '30'])
    try {
      writeFileSync(
        path,
        `${JSON.stringify({
          version: 1,
          pid: foreign.pid,
          processStarted: 'Sun Jan  1 00:00:00 1970',
          executable: '/old/bin/telegram-runtime',
          command: '/old/bin/telegram-runtime run',
          instance: 'dead-runtime-instance',
        })}\n`,
        { mode: 0o600 },
      )

      const release = acquireProcessLock(path, 'bot "pid_reuse_v1_bot"')
      expect(JSON.parse(readFileSync(path, 'utf8')).pid).toBe(process.pid)
      expect(() => process.kill(foreign.pid, 0)).not.toThrow()
      release()
    } finally {
      foreign.kill()
      await foreign.exited
      rmSync(dir, { recursive: true, force: true })
    }
  })

  test('a concurrent real lock owner still blocks a second runtime', async () => {
    const { dir, path } = tempLock()
    const ready = join(dir, 'ready')
    const helper = join(dir, 'holder.ts')
    const moduleUrl = new URL('../src/botLock.ts', import.meta.url).href
    writeFileSync(
      helper,
      `import { acquireProcessLock } from ${JSON.stringify(moduleUrl)}\n` +
        `const release = acquireProcessLock(${JSON.stringify(path)}, 'bot "concurrent_bot"')\n` +
        `await Bun.write(${JSON.stringify(ready)}, String(process.pid))\n` +
        `process.once('SIGTERM', () => { release(); process.exit(0) })\n` +
        `await new Promise(() => {})\n`,
    )
    const holder = Bun.spawn([process.execPath, helper], { stderr: 'pipe' })
    try {
      await waitFor(ready)
      const holderPid = Number(readFileSync(ready, 'utf8'))
      expect(holderPid).toBe(holder.pid)
      expect(() => acquireProcessLock(path, 'bot "concurrent_bot"')).toThrow(
        `bot "concurrent_bot" is already owned by pid ${holder.pid}`,
      )
    } finally {
      holder.kill('SIGTERM')
      await holder.exited
      rmSync(dir, { recursive: true, force: true })
    }
  })
})

// Confine the ps fault to a disposable process; all other probes use real ps.
test('self identification retries a complete snapshot; unknown live owner remains protected', () => {
  const { dir, path } = tempLock()
  const helper = join(dir, 'probe.ts')
  try {
    writeFileSync(helper, `
      import { mock } from 'bun:test'
      import { spawnSync } from 'child_process'
      const original = spawnSync
      let mode = process.argv[2]
      mock.module('child_process', () => ({
        spawnSync(...args) {
          const [cmd, fields] = args
          if (cmd === '/bin/ps') {
            const self = fields.at(-1) === String(process.pid)
            console.log(fields[2])
            if (mode !== 'done' && fields[2] === 'comm=' && self === (mode !== 'foreign')) {
              if (mode === 'once') mode = 'done'
              return { status: 1, stdout: '', stderr: 'private' }
            }
          }
          return original(...args)
        }
      }))
      const { acquireProcessLock } = await import(${JSON.stringify(new URL('../src/botLock.ts', import.meta.url).href)})
      try {
        acquireProcessLock(${JSON.stringify(path)}, 'probe')()
      } catch (error) {
        console.error(error.message)
        process.exitCode = 1
      }
    `)
    const run = (mode: string) => Bun.spawnSync([process.execPath, helper, mode])
    const once = run('once')
    expect(once.exitCode).toBe(0)
    expect(once.stdout.toString().trim().split('\n')).toEqual([
      'lstart=', 'comm=', 'lstart=', 'comm=', 'command=', 'lstart=',
    ])
    expect(once.stderr.toString()).toContain('comm:exit=1')
    expect(once.stderr.toString()).not.toContain('private')
    expect(existsSync(path)).toBe(false)

    const original = `${process.pid}\n`
    writeFileSync(path, original)
    const persistent = run('persistent')
    expect(persistent.exitCode).toBe(1)
    expect(persistent.stderr.toString()).toContain('cannot identify current process')
    expect(persistent.stdout.toString().match(/comm=/g)).toHaveLength(3)
    expect(readFileSync(path, 'utf8')).toBe(original)
    const foreign = run('foreign')
    expect(foreign.exitCode).toBe(1)
    expect(foreign.stderr.toString()).toContain(`already owned by pid ${process.pid}`)
    expect(readFileSync(path, 'utf8')).toBe(original)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})
