import { readFileSync } from 'node:fs'
import { sandbox } from '../engine/runner-sandbox.mjs'

const file = process.argv[2]
process.exitCode = 125
if (/^[a-z_]+\.(?:py|mjs)$/.test(file)) {
  const command = file.endsWith('.py') ? ['python3','-B','-s','-E','-S','-X','utf8',file] : ['node',file]
  const input = readFileSync(0)
  const result = await sandbox([process.cwd()],command,5000,input)
  if (!result.blocked && !result.issue && Number.isInteger(result.code)) {
    process.exitCode = result.code
    if (!result.code) process.stdout.write(result.stdout)
  }
}
