import { spawn } from 'node:child_process'

const TIMEOUT = 5 * 60 * 1000

/**
 * Runs argv without a shell. Interactive commands own the terminal; the others
 * get no stdin, so an unexpected prompt fails instead of hanging.
 */
export function exec(argv, { cwd, interactive = false, timeout = TIMEOUT } = {}) {
  return new Promise((resolve) => {
    const child = spawn(argv[0], argv.slice(1), {
      cwd,
      stdio: interactive ? 'inherit' : ['ignore', 'pipe', 'pipe'],
      env: { ...process.env, DO_NOT_TRACK: '1', DISABLE_TELEMETRY: '1', OPENSPEC_TELEMETRY: '0', GIT_TERMINAL_PROMPT: '0' },
    })
    let stdout = ''
    let stderr = ''
    child.stdout?.on('data', (d) => (stdout += d))
    child.stderr?.on('data', (d) => (stderr += d))
    const finish = (ok, reason = '') => {
      clearTimeout(timer)
      resolve({ ok, stdout, stderr: stderr + reason })
    }
    const timer = interactive ? undefined : setTimeout(() => {
      child.kill()
      finish(false, `\nstopped after ${timeout / 1000} s without finishing`)
    }, timeout)
    child.on('error', (e) => finish(false, e.message))
    child.on('close', (code, signal) => finish(code === 0, signal ? `\nstopped by ${signal}` : ''))
  })
}

export const quote = (argv) => argv.map((a) => (/^[\w@%+=:,./-]+$/.test(a) ? a : `'${a.replaceAll("'", "'\\''")}'`)).join(' ')

/** Last meaningful lines of a failed command. */
export function tail({ stdout, stderr }, lines = 4) {
  const text = `${stdout}\n${stderr}`.replace(/\x1b\[[0-9;?]*[a-zA-Z]/g, '')
  return text.split('\n').map((l) => l.trim()).filter((l) => /\w/.test(l)).slice(-lines).join('\n')
}
