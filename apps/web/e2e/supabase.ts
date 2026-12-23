import { createServer } from 'node:http'
import { text } from 'node:stream/consumers'
import { createStandIn } from '../../../supabase/tests/stand-in.ts'
import { CLOUD, CODE } from './addresses.ts'

const standIn = await createStandIn(CODE)

createServer(async (request, response) => {
  response.setHeader('access-control-allow-origin', '*')
  response.setHeader(
    'access-control-allow-headers',
    request.headers['access-control-request-headers'] ?? '*',
  )
  response.setHeader('access-control-allow-methods', 'GET, POST, DELETE')
  if (request.method === 'OPTIONS') return response.end()
  const result = await standIn.answer({
    url: new URL(request.url ?? '/', CLOUD),
    method: request.method ?? 'GET',
    authorization: request.headers.authorization,
    body: await text(request),
  })
  response.writeHead(result.status, { 'content-type': result.headers.get('content-type') ?? '' })
  response.end(await result.text())
}).listen(new URL(CLOUD).port)
