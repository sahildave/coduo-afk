import { createServer } from 'node:net'

export const freePort = async () => {
  const probe = createServer()
  try {
    await new Promise((resolve, reject) => {
      probe.once('error', reject)
      probe.listen(0, '127.0.0.1', resolve)
    })
    return probe.address().port
  } finally {
    await new Promise((resolve) => probe.close(resolve))
  }
}
