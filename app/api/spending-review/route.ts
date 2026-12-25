import { saveBatchApproval } from '@/lib/adapters/spending-batch-review'
import { loadSpendingPilot } from '@/lib/adapters/spending-view'
import { mayChange, viewerFrom } from '@/lib/viewer-role'
import { ownerReviewDirectory, ownerReviewKey, ownerReviewOrigin, reviewOutcomesFor, saveReviewNote } from '@/lib/adapters/spending-owner-review'

export async function POST(request: Request) {
  const viewer = viewerFrom(request.headers)
  if (!mayChange(viewer, 'spending-review')) return new Response(null, { status: 403 })
  const directory = ownerReviewDirectory()
  if (!directory || !ownerReviewOrigin(request.headers.get('origin'), request.headers.get('sec-fetch-site')))
    return new Response(null, { status: 403 })
  if (!request.headers.get('content-type')?.startsWith('application/x-www-form-urlencoded'))
    return new Response(null, { status: 415 })
  const reader = request.body?.getReader()
  if (!reader) return new Response(null, { status: 400 })
  const decoder = new TextDecoder('utf-8', { fatal: true })
  let size = 0
  let raw = ''
  try {
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      size += value.length
      if (size > 8192) {
        await reader.cancel()
        return new Response(null, { status: 413 })
      }
      raw += decoder.decode(value, { stream: true })
    }
    raw += decoder.decode()
  } catch {
    return new Response(null, { status: 400 })
  }
  const form = new URLSearchParams(raw)
  if (form.get('action') === 'batch') {
    // One approval covers a whole statement and cannot be taken back here, so it is the owner's.
    if (!mayChange(viewer)) return new Response(null, { status: 403 })
    form.delete('action')
    if (!saveBatchApproval(directory, form)) return new Response(null, { status: 409 })
    return new Response(null, { status: 303, headers: { Location: '/data-ops#spending-batches' } })
  }
  const key = form.get('key')
  const note = form.get('note')?.trim()
  if (!key || !/^[a-f0-9]{64}$/.test(key) || !note || note.length > 500 || note.includes('\0'))
    return new Response(null, { status: 400 })
  const spending = loadSpendingPilot()
  const hold = spending.status === 'available' ? spending.snapshot.holds.find(e => ownerReviewKey(e) === key) : undefined
  if (!hold) return new Response(null, { status: 409 })
  const outcome = reviewOutcomesFor(hold).find(value => value === form.get('outcome'))
  if (!outcome) return new Response(null, { status: 400 })
  saveReviewNote(directory, hold, note, outcome)
  return new Response(null, { status: 303, headers: { Location: '/data-ops#spending-owner-review' } })
}
