import { isIP } from 'node:net'

export function getClientAddress(req) {
  if(process.env.DREYPELLA_TRUST_PROXY==='true') {
    const forwarded=req.headers?.['x-forwarded-for']
    if(typeof forwarded==='string') {
      const candidate=forwarded.split(',')[0].trim()
      if(isIP(candidate))return candidate
    }
  }
  return req.socket?.remoteAddress||'unknown'
}
