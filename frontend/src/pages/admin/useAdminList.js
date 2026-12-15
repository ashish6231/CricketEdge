import { useEffect, useReducer, useState } from 'react'

const pending = { rows: [], pagination: {}, loading: true, error: null }

// Changing filters or retrying invalidates any earlier response for this list.
export function useAdminList(request) {
  const [version, reload] = useReducer(value => value + 1, 0)
  const [result, setResult] = useState(pending)

  useEffect(() => {
    let current = true
    setResult(pending)
    request().then(({ data, pagination }) => {
      if (!Array.isArray(data)) throw new Error('Missing list')
      if (current) setResult({ rows: data, pagination: pagination || {}, loading: false, error: null })
    }).catch(error => {
      if (current) setResult({ ...pending, loading: false, error: error?.detail || 'Unable to load this list.' })
    })
    return () => { current = false }
  }, [request, version])

  return { ...result, reload }
}
