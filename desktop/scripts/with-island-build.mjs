import { spawn } from 'node:child_process'
import { access, copyFile, mkdir } from 'node:fs/promises'
import { constants as fsConstants } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const scriptDir = dirname(fileURLToPath(import.meta.url))
const desktopDir = resolve(scriptDir, '..')
const islandDir = resolve(desktopDir, 'island-swift')

const target = process.argv[2]
// Modern Node requires an explicit command interpreter to run Windows batch files.
const npmCmd = process.platform === 'win32' ? (process.env.ComSpec || 'cmd.exe') : 'npm'
const npmArgs = process.platform === 'win32' ? ['/d', '/c', 'npm.cmd'] : []

const tasks = {
  dev: {
    swiftConfig: 'debug',
    cmd: npmCmd,
    args: [...npmArgs, 'run', 'dev', '--prefix', 'ui'],
  },
  build: {
    swiftConfig: 'release',
    cmd: npmCmd,
    args: [...npmArgs, 'run', 'build', '--prefix', 'ui'],
  },
}

function run(command, args, cwd = desktopDir) {
  return new Promise((resolveRun, rejectRun) => {
    const child = spawn(command, args, {
      cwd,
      stdio: 'inherit',
      env: process.env,
    })

    child.on('error', rejectRun)
    child.on('exit', (code, signal) => {
      if (signal) {
        rejectRun(new Error(`${command} exited via signal ${signal}`))
        return
      }
      if (code !== 0) {
        rejectRun(new Error(`${command} ${args.join(' ')} exited with code ${code}`))
        return
      }
      resolveRun()
    })
  })
}

async function shouldBuildIsland() {
  if (process.platform !== 'darwin') return false
  try {
    await access(resolve(islandDir, 'Package.swift'), fsConstants.F_OK)
    return true
  } catch {
    return false
  }
}

async function main() {
  const task = tasks[target]
  if (!task) {
    throw new Error(`Unsupported target "${target}". Expected one of: ${Object.keys(tasks).join(', ')}`)
  }

  if (await shouldBuildIsland()) {
    console.log(`[island] Building Swift floating island (${task.swiftConfig})...`)
    await run('swift', ['build', '--package-path', islandDir, '-c', task.swiftConfig])
    // A preceding cargo test can leave its debug helper in the shared resource
    // directory while Cargo considers the release build script up to date.
    if (target === 'build') {
      const stage = resolve(desktopDir, 'src-tauri/target/island')
      await mkdir(stage, { recursive: true })
      await copyFile(resolve(islandDir, '.build/release/TokenNetIsland'), resolve(stage, 'TokenNetIsland'))
    }
  }

  await run(task.cmd, task.args)
}

main().catch((error) => {
  console.error('[island] Failed to prepare desktop app:', error)
  process.exit(1)
})
