'use client'

import { useRouter } from 'next/navigation'
import { Select } from '@/components/form'

/** A sort choice that lives in the URL, for a list with no column headers to click. */
export function SortSelect({ label, value, options }: { label: string; value: string; options: { key: string; href: string; label: string }[] }) {
  const router = useRouter()
  return (
    <Select
      aria-label={label}
      value={value}
      onChange={(event) => {
        const next = options.find((option) => option.key === event.target.value)
        if (next) router.replace(next.href, { scroll: false })
      }}
    >
      {/* A sort picked from a column header on a wider screen may not be one of these. */}
      {!options.some((option) => option.key === value) && <option value={value}>{label}</option>}
      {options.map((option) => (
        <option key={option.key} value={option.key}>{option.label}</option>
      ))}
    </Select>
  )
}
